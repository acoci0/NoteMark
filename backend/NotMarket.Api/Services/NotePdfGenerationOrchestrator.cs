using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

public sealed class NotePdfGenerationOrchestrator(
    AppDbContext db,
    PdfAttemptLease attemptLease,
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    INoteDocumentStorage storage,
    INoteContentConversionService
        contentConversionService,
    ILatexDocumentRenderer documentRenderer,
    ILatexPdfCompiler pdfCompiler,
    IOptions<OpenAiOptions> openAiOptions,
    IOptions<NotePdfGenerationOptions>
        pdfGenerationOptions,
    ILogger<NotePdfGenerationOrchestrator> logger)
    : INotePdfGenerationOrchestrator
{
    private static readonly JsonSerializerOptions
        ArtifactJsonOptions =
            new(JsonSerializerDefaults.Web)
            {
                PropertyNameCaseInsensitive =
                    true
            };

    private readonly OpenAiOptions
        _openAiOptions =
            openAiOptions.Value;

    private readonly NotePdfGenerationOptions
        _pdfGenerationOptions =
            pdfGenerationOptions.Value;

    public async Task<NotePdfGenerationResult>
        GenerateAsync(
            Guid noteSubmissionId,
            CancellationToken cancellationToken)
    {
        if (noteSubmissionId == Guid.Empty)
        {
            throw new ArgumentException(
                "PDF üretilecek not gönderim ID'si geçersiz.",
                nameof(noteSubmissionId));
        }

        /*
         * Aynı notun iki worker tarafından aynı
         * anda işlenmesini engellemek için kayıt
         * atomik olarak PdfGenerating durumuna
         * geçirilir.
         */
        var leaseSeconds = Math.Clamp(
            configuration.GetValue<int?>("PdfAttemptLease:Seconds")
                ?? 120,
            6,
            900);

        var attempt = await attemptLease.ClaimAsync(
            noteSubmissionId,
            leaseSeconds,
            cancellationToken);

        if (attempt is null || attempt.LeaseToken is null)
            throw new InvalidOperationException(
                "PDF üretimi başka bir worker tarafından işleniyor veya üretime uygun değil.");

        var attemptId = attempt.Id;
        var leaseToken = attempt.LeaseToken.Value;

        using var workCancellation =
            CancellationTokenSource.CreateLinkedTokenSource(
                cancellationToken);

        using var heartbeatCancellation =
            CancellationTokenSource.CreateLinkedTokenSource(
                cancellationToken);

        var heartbeat = RenewLeaseUntilStoppedAsync(
            attemptId,
            leaseToken,
            leaseSeconds,
            workCancellation,
            heartbeatCancellation.Token);

        cancellationToken = workCancellation.Token;

        var publicationStagingStarted = false;
        var totalTimer = Stopwatch.StartNew();
        var stageTimer = Stopwatch.StartNew();
        var stage = "SUBMISSION_LOAD";

        using var logScope = logger.BeginScope(
            new Dictionary<string, object>
            {
                ["PdfAttemptId"] = attemptId,
                ["NoteSubmissionId"] = noteSubmissionId
            });

        void EnterStage(string next)
        {
            logger.LogInformation(
                "PDF stage completed. AttemptId: {AttemptId}, Stage: {Stage}, DurationMs: {DurationMs}",
                attemptId, stage, stageTimer.ElapsedMilliseconds);

            stage = next;
            stageTimer.Restart();

            logger.LogInformation(
                "PDF stage started. AttemptId: {AttemptId}, Stage: {Stage}",
                attemptId, stage);
        }

        logger.LogInformation(
            "PDF generation started. AttemptId: {AttemptId}, NoteSubmissionId: {NoteSubmissionId}",
            attemptId, noteSubmissionId);

        try
        {
            var submission =
                await db.NoteSubmissions
                    .Include(
                        x => x.Request)
                    .Include(
                        x => x.PdfGenerationArtifact)
                    .SingleAsync(
                        x =>
                            x.Id ==
                                noteSubmissionId,
                        cancellationToken);

            /*
             * PdfGeneration durumuna yalnızca:
             *
             * - AI AutoApprove kararı veya
             * - admin manuel onayı
             *
             * sonucunda geçilmiş olmalıdır.
             */
            EnterStage("APPROVAL_VALIDATION");

            logger.LogInformation(
                "PDF attempt number. AttemptId: {AttemptId}, AttemptNumber: {AttemptNumber}",
                attemptId, submission.PdfGenerationAttemptCount);

            await ValidateGenerationApprovalAsync(
                submission,
                cancellationToken);

            EnterStage("PUBLICATION_LOOKUP");

            var staged = await db.NotePdfPublications.SingleOrDefaultAsync(
                x => x.AttemptId == attemptId, cancellationToken);
            if (staged is not null)
            {
                publicationStagingStarted = true;
                EnterStage("PUBLICATION_RECOVERY");
                var recovered = await PublishAsync(
                    submission, staged, leaseToken, cancellationToken,
                    EnterStage);
                EnterStage("COMPLETED");
                return recovered;
            }

            EnterStage("SOURCE_READ");

            await using var originalDocument =
                await storage.OpenReadAsync(
                    submission.OriginalBlobPath,
                    cancellationToken);

            if (originalDocument is null)
            {
                throw new FileNotFoundException(
                    "PDF üretimi için orijinal not dosyası bulunamadı.",
                    submission.OriginalBlobPath);
            }

            var documentBytes =
                await ReadWithLimitAsync(
                    originalDocument,
                    _openAiOptions
                        .MaxDocumentBytes,
                    cancellationToken);

            if (
                documentBytes.Length >
                _openAiOptions.MaxDocumentBytes
            )
            {
                throw new InvalidOperationException(
                    "Orijinal not PDF'i izin verilen dosya boyutunu aşıyor.");
            }

            EnterStage("CONVERSION_CACHE_LOOKUP");

            var sourceDocumentSha256 =
                CalculateSha256(
                    documentBytes);

            var artifact =
                submission
                    .PdfGenerationArtifact;

            NoteDocumentModel? document =
                null;

            /*
             * Birinci seviye cache:
             *
             * Kaynak PDF, model ve prompt
             * değişmemişse OpenAI tekrar
             * çağrılmaz.
             */
            var conversionCacheHit =
                artifact is not null &&
                string.Equals(
                    artifact.SourceDocumentSha256,
                    sourceDocumentSha256,
                    StringComparison
                        .OrdinalIgnoreCase) &&
                string.Equals(
                    artifact.ModelName,
                    _pdfGenerationOptions.Model,
                    StringComparison.Ordinal) &&
                string.Equals(
                    artifact.PromptVersion,
                    _pdfGenerationOptions
                        .PromptVersion,
                    StringComparison.Ordinal) &&
                !string.IsNullOrWhiteSpace(
                    artifact.DocumentModelJson);

            if (conversionCacheHit)
            {
                try
                {
                    document =
                        JsonSerializer
                            .Deserialize<
                                NoteDocumentModel>(
                                artifact!
                                    .DocumentModelJson,
                                ArtifactJsonOptions);

                    if (document is null)
                    {
                        conversionCacheHit =
                            false;
                    }
                }
                catch (JsonException exception)
                {
                    conversionCacheHit =
                        false;

                    logger.LogWarning(
                        exception,
                        "PDF artifact belge modeli okunamadı. OpenAI dönüşümü yeniden yapılacak. NoteSubmissionId: {NoteSubmissionId}",
                        submission.Id);
                }
            }

            string modelName;
            string promptVersion;
            DateTimeOffset convertedAt;

            if (!conversionCacheHit)
            {
                EnterStage("OPENAI_CONVERSION");

                var conversionInput =
                    new NoteContentConversionInput(
                        submission.Id,
                        submission.Title,
                        submission.Request
                            .UniversityName,
                        submission.Request
                            .DepartmentName,
                        submission.Request
                            .CourseName,
                        submission.Request
                            .CriteriaJson,
                        Path.GetFileName(
                            submission
                                .OriginalBlobPath),
                        "application/pdf",
                        documentBytes);

                /*
                 * Cache geçersizse orijinal PDF
                 * yeniden yapılandırılmış belge
                 * modeline dönüştürülür.
                 */
                var conversionResult =
                    await contentConversionService
                        .ConvertAsync(
                            conversionInput,
                            cancellationToken);

                document =
                    conversionResult.Document;

                modelName =
                    conversionResult.ModelName;

                promptVersion =
                    conversionResult
                        .PromptVersion;

                convertedAt =
                    conversionResult
                        .ConvertedAt;
            }
            else
            {
                modelName =
                    artifact!.ModelName;

                promptVersion =
                    artifact.PromptVersion;

                convertedAt =
                    artifact.ConvertedAt;

                logger.LogInformation(
                    "PDF içerik dönüşüm artifact cache hit. OpenAI çağrısı atlandı. NoteSubmissionId: {NoteSubmissionId}",
                    submission.Id);
            }

            /*
             * İkinci seviye cache:
             *
             * İçerik modeli geçerliyse ve
             * LaTeX şablon sürümü de aynıysa
             * mevcut LaTeX kaynağı kullanılır.
             *
             * Yalnızca şablon değişmişse OpenAI
             * çağrılmadan yeniden render edilir.
             */
            EnterStage("LATEX_CACHE_LOOKUP");

            var latexCacheHit =
                conversionCacheHit &&
                artifact is not null &&
                string.Equals(
                    artifact.TemplateVersion,
                    _pdfGenerationOptions
                        .TemplateVersion,
                    StringComparison.Ordinal) &&
                !string.IsNullOrWhiteSpace(
                    artifact.LatexSource);

            logger.LogInformation(
                "PDF cache status. AttemptId: {AttemptId}, ConversionCacheHit: {ConversionCacheHit}, LatexCacheHit: {LatexCacheHit}",
                attemptId, conversionCacheHit, latexCacheHit);

            string latexSource;
            string templateVersion;
            DateTimeOffset renderedAt;

            if (latexCacheHit)
            {
                latexSource =
                    artifact!.LatexSource;

                templateVersion =
                    artifact.TemplateVersion;

                renderedAt =
                    artifact.RenderedAt;

                logger.LogInformation(
                    "PDF LaTeX artifact cache hit. Render işlemi atlandı. NoteSubmissionId: {NoteSubmissionId}",
                    submission.Id);
            }
            else
            {
                EnterStage("LATEX_RENDER");

                var generatedAt =
                    DateTimeOffset.UtcNow;

                var renderInput =
                    new LatexDocumentRenderInput(
                        new LatexDocumentMetadata(
                            submission.Id,
                            submission.Title,
                            submission.Request
                                .UniversityName,
                            submission.Request
                                .DepartmentName,
                            submission.Request
                                .CourseName,
                            generatedAt),
                        document ??
                        throw new InvalidOperationException(
                            "PDF üretimi için belge modeli oluşturulamadı."));

                var renderResult =
                    documentRenderer.Render(
                        renderInput);

                latexSource =
                    renderResult.Source;

                templateVersion =
                    renderResult
                        .TemplateVersion;

                renderedAt =
                    DateTimeOffset.UtcNow;
            }

            /*
             * Cache miss olduğunda veya yalnızca
             * template değiştiğinde artifact
             * güncellenir.
             *
             * Bu kayıt PDF derlenmeden önce
             * saklanır. Böylece derleme daha sonra
             * başarısız olsa bile OpenAI dönüşümü
             * retry sırasında tekrar yapılmaz.
             */
            if (
                !conversionCacheHit ||
                !latexCacheHit
            )
            {
                EnterStage("ARTIFACT_PERSISTENCE");

                var documentModelJson =
                    conversionCacheHit
                        ? artifact!
                            .DocumentModelJson
                        : JsonSerializer.Serialize(
                            document ??
                            throw new InvalidOperationException(
                                "Artifact için belge modeli bulunamadı."),
                            ArtifactJsonOptions);

                if (artifact is null)
                {
                    artifact =
                        new NotePdfGenerationArtifact
                        {
                            NoteSubmissionId =
                                submission.Id,
                            NoteSubmission =
                                submission,
                            SourceDocumentSha256 =
                                sourceDocumentSha256,
                            DocumentModelJson =
                                documentModelJson,
                            LatexSource =
                                latexSource,
                            ModelName =
                                modelName,
                            PromptVersion =
                                promptVersion,
                            TemplateVersion =
                                templateVersion,
                            ConvertedAt =
                                convertedAt,
                            RenderedAt =
                                renderedAt,
                            UpdatedAt =
                                DateTimeOffset.UtcNow
                        };

                    db.NotePdfGenerationArtifacts
                        .Add(artifact);

                    submission
                        .PdfGenerationArtifact =
                            artifact;
                }
                else
                {
                    artifact
                        .SourceDocumentSha256 =
                            sourceDocumentSha256;

                    artifact.DocumentModelJson =
                        documentModelJson;

                    artifact.LatexSource =
                        latexSource;

                    artifact.ModelName =
                        modelName;

                    artifact.PromptVersion =
                        promptVersion;

                    artifact.TemplateVersion =
                        templateVersion;

                    artifact.ConvertedAt =
                        convertedAt;

                    artifact.RenderedAt =
                        renderedAt;

                    artifact.UpdatedAt =
                        DateTimeOffset.UtcNow;
                }

                await using var cacheTx =
                    await db.Database.BeginTransactionAsync(
                        cancellationToken);

                await attemptLease.LockSubmissionAsync(
                    noteSubmissionId, cancellationToken);

                if (!await attemptLease.FenceAsync(
                    attemptId, leaseToken, cancellationToken))
                {
                    throw new OperationCanceledException(
                        "PDF attempt ownership lost.");
                }

                await db.SaveChangesAsync(cancellationToken);
                await cacheTx.CommitAsync(cancellationToken);
            }

            /*
             * LaTeX kaynağı izole geçici klasörde
             * gerçek PDF dosyasına dönüştürülür.
             */
            logger.LogInformation(
                "PDF generation metadata. AttemptId: {AttemptId}, Model: {Model}, PromptVersion: {PromptVersion}, TemplateVersion: {TemplateVersion}",
                attemptId, modelName, promptVersion, templateVersion);

            EnterStage("PDF_COMPILATION");

            var compilationResult =
                await pdfCompiler.CompileAsync(
                    new LatexPdfCompilationInput(
                        submission.Id,
                        latexSource),
                    cancellationToken);

            if (compilationResult.PdfBytes.Length == 0 ||
                compilationResult.PdfBytes.Length > _pdfGenerationOptions.MaxGeneratedPdfBytes)
            {
                throw new InvalidOperationException("Üretilen PDF izin verilen boyutta değil.");
            }

            logger.LogInformation(
                "PDF compiler completed. AttemptId: {AttemptId}, Compiler: {Compiler}, Bytes: {Bytes}",
                attemptId, compilationResult.CompilerName,
                compilationResult.PdfBytes.Length);

            EnterStage("PUBLICATION_STAGING");

            staged = new NotePdfPublication
            {
                AttemptId = attemptId,
                Bytes = compilationResult.PdfBytes,
                ModelName = modelName,
                PromptVersion = promptVersion,
                TemplateVersion = templateVersion,
                CompilerName = compilationResult.CompilerName,
                CompiledAt = compilationResult.CompiledAt
            };

            await using (var stageTx =
                await db.Database.BeginTransactionAsync(cancellationToken))
            {
                await attemptLease.LockSubmissionAsync(noteSubmissionId, cancellationToken);
                if (!await attemptLease.FenceAsync(attemptId, leaseToken, cancellationToken))
                    throw new OperationCanceledException("PDF attempt ownership lost.");

                db.NotePdfPublications.Add(staged);
                publicationStagingStarted = true; // The commit can be uncertain.
                await db.SaveChangesAsync(cancellationToken);
                await stageTx.CommitAsync(CancellationToken.None);
            }

            EnterStage("PUBLICATION");
            var result = await PublishAsync(
                submission, staged, leaseToken, cancellationToken,
                EnterStage);
            EnterStage("COMPLETED");
            return result;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            logger.LogWarning(
                "PDF generation cancelled. AttemptId: {AttemptId}, Stage: {Stage}, DurationMs: {DurationMs}",
                attemptId, stage, stageTimer.ElapsedMilliseconds);
            throw;
        }
        catch (Exception exception)
        {
            var errorCode = ClassifyFailure(stage, exception);

            var httpStatus = exception is HttpRequestException http &&
                http.StatusCode.HasValue
                    ? (int?)http.StatusCode.Value
                    : null;

            logger.LogError(
                "PDF generation stage failed. AttemptId: {AttemptId}, Stage: {Stage}, ErrorCode: {ErrorCode}, ExceptionType: {ExceptionType}, HttpStatus: {HttpStatus}, DurationMs: {DurationMs}, RecoverablePublication: {RecoverablePublication}",
                attemptId, stage, errorCode, exception.GetType().Name,
                httpStatus, stageTimer.ElapsedMilliseconds,
                publicationStagingStarted);

            // A publish failure or uncertain commit is recoverable at the same
            // key after the lease expires; do not mark failed or delete its PDF.
            if (!publicationStagingStarted)
                await MarkGenerationFailedAsync(noteSubmissionId, attemptId, leaseToken, exception);

            throw;
        }
        finally
        {
            heartbeatCancellation.Cancel();
            await heartbeat;

            logger.LogInformation(
                "PDF generation ended. AttemptId: {AttemptId}, FinalStage: {Stage}, TotalDurationMs: {TotalDurationMs}",
                attemptId, stage, totalTimer.ElapsedMilliseconds);
        }
    }

    private async Task<NotePdfGenerationResult> PublishAsync(
        NoteSubmission submission,
        NotePdfPublication staged,
        Guid leaseToken,
        CancellationToken ct,
        Action<string> enterStage)
    {
        enterStage("STORAGE_UPLOAD");

        var destination = NoteGeneratedPath.ForAttempt(submission.Id, staged.AttemptId);
        await using var document = new MemoryStream(staged.Bytes, writable: false);
        var path = await storage.SaveGeneratedAsync(destination, document, ct);
        if (!string.Equals(path, destination, StringComparison.Ordinal))
            throw new InvalidOperationException("Unexpected generated PDF destination.");

        enterStage("PUBLICATION_DATABASE");

        var previous = submission.GeneratedPdfBlobPath;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await attemptLease.LockSubmissionAsync(submission.Id, ct);
            if (!await attemptLease.FenceAsync(staged.AttemptId, leaseToken, ct))
                throw new OperationCanceledException("PDF attempt ownership lost.");

            var attempt = await db.NotePdfGenerationAttempts.SingleAsync(
                x => x.Id == staged.AttemptId, ct);
            attempt.Status = PdfGenerationAttemptStatus.Completed;
            attempt.CompletedAt = DateTimeOffset.UtcNow;
            attempt.ResultBlobPath = path;
            attempt.ErrorCode = null;
            attempt.LeaseToken = null;
            attempt.LeaseExpiresAt = null;

            submission.GeneratedPdfBlobPath = path;
            submission.PdfGeneratedAt = staged.CompiledAt;
            submission.PdfGenerationModelName = staged.ModelName;
            submission.PdfConversionPromptVersion = staged.PromptVersion;
            submission.PdfTemplateVersion = staged.TemplateVersion;
            submission.PdfCompilerName = staged.CompilerName;
            submission.PdfGenerationError = null;
            submission.Status = NoteSubmissionStatus.Approved;

            // Keep the bytes until the same transaction publishes the reference.
            db.NotePdfPublications.Remove(staged);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(CancellationToken.None);
        }

        enterStage("PUBLICATION_CLEANUP");

        if (!string.IsNullOrWhiteSpace(previous) &&
            !string.Equals(previous, path, StringComparison.Ordinal))
            await TryDeleteOldDocumentAsync(previous);

        return new NotePdfGenerationResult(submission.Id, path, staged.Bytes.Length,
            staged.ModelName, staged.PromptVersion, staged.TemplateVersion,
            staged.CompilerName, staged.CompiledAt);
    }

    private async Task RenewLeaseUntilStoppedAsync(
        Guid attemptId,
        Guid leaseToken,
        int seconds,
        CancellationTokenSource workCancellation,
        CancellationToken stoppingToken)
    {
        try
        {
            using var timer = new PeriodicTimer(
                TimeSpan.FromSeconds(seconds / 3.0));

            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                await using var scope =
                    scopeFactory.CreateAsyncScope();

                var lease = scope.ServiceProvider
                    .GetRequiredService<PdfAttemptLease>();

                using var deadline =
                    CancellationTokenSource.CreateLinkedTokenSource(
                        stoppingToken);

                deadline.CancelAfter(
                    TimeSpan.FromSeconds(seconds / 3.0));

                var renewed = await lease.RenewAsync(
                    attemptId,
                    leaseToken,
                    seconds,
                    deadline.Token);

                if (!renewed)
                {
                    workCancellation.Cancel();
                    return;
                }
            }
        }
        catch (OperationCanceledException)
            when (stoppingToken.IsCancellationRequested)
        {
        }
        catch (Exception exception)
        {
            logger.LogWarning(
                exception,
                "PDF attempt lease renewal failed. AttemptId: {AttemptId}",
                attemptId);

            workCancellation.Cancel();
        }
    }

    private static string ClassifyFailure(
        string stage,
        Exception exception)
    {
        var timeout = exception is TimeoutException ||
            exception.GetBaseException() is TimeoutException;

        return stage switch
        {
            "OPENAI_CONVERSION" when timeout
                => "OPENAI_TIMEOUT",
            "OPENAI_CONVERSION" when exception is HttpRequestException http &&
                http.StatusCode.HasValue
                => "OPENAI_HTTP_ERROR",
            "OPENAI_CONVERSION" when exception is HttpRequestException
                => "OPENAI_NETWORK_ERROR",
            "OPENAI_CONVERSION" when exception is JsonException
                => "OPENAI_INVALID_JSON",
            "OPENAI_CONVERSION" when exception is OperationCanceledException
                => "OPENAI_REQUEST_CANCELLED",
            "OPENAI_CONVERSION"
                => "OPENAI_CONVERSION_FAILED",
            "SOURCE_READ"
                => "SOURCE_READ_FAILED",
            "LATEX_RENDER"
                => "LATEX_RENDER_FAILED",
            "PDF_COMPILATION" when timeout
                => "PDF_COMPILATION_TIMEOUT",
            "PDF_COMPILATION"
                => "PDF_COMPILATION_FAILED",
            "STORAGE_UPLOAD"
                => "STORAGE_UPLOAD_FAILED",
            "PUBLICATION_DATABASE"
                => "PUBLICATION_DATABASE_FAILED",
            "PUBLICATION_STAGING"
                => "PUBLICATION_STAGING_FAILED",
            "ARTIFACT_PERSISTENCE"
                => "ARTIFACT_PERSISTENCE_FAILED",
            "APPROVAL_VALIDATION"
                => "APPROVAL_VALIDATION_FAILED",
            _ => "PDF_STAGE_FAILED"
        };
    }

    private static string CalculateSha256(
        ReadOnlySpan<byte> bytes)
    {
        return Convert.ToHexString(
                SHA256.HashData(bytes))
            .ToLowerInvariant();
    }

    private async Task
        ValidateGenerationApprovalAsync(
            NoteSubmission submission,
            CancellationToken cancellationToken)
    {
        /*
         * Admin onayında ReviewedByUserId
         * dolu olacaktır.
         */
        if (
            submission.ReviewedByUserId
            is not null
        )
        {
            return;
        }

        /*
         * Admin onayı yoksa son AI incelemesinin
         * AutoApprove olması gerekir.
         */
        var latestDecision =
            await db.NoteAiReviews
                .AsNoTracking()
                .Where(
                    x =>
                        x.NoteSubmissionId ==
                            submission.Id)
                .OrderByDescending(
                    x => x.ReviewedAt)
                .Select(
                    x =>
                        (NoteReviewDecision?)
                            x.Decision)
                .FirstOrDefaultAsync(
                    cancellationToken);

        if (
            latestDecision !=
            NoteReviewDecision.AutoApprove
        )
        {
            throw new InvalidOperationException(
                "Not için geçerli AI otomatik onayı veya admin onayı bulunmuyor.");
        }
    }

    private async Task MarkGenerationFailedAsync(
        Guid noteSubmissionId,
        Guid attemptId,
        Guid leaseToken,
        Exception exception)
    {
        try
        {
            db.ChangeTracker.Clear();

            using var deadline =
                new CancellationTokenSource(
                    TimeSpan.FromSeconds(15));

            var ct = deadline.Token;

            await using var tx =
                await db.Database.BeginTransactionAsync(ct);

            await attemptLease.LockSubmissionAsync(
                noteSubmissionId, ct);

            if (!await attemptLease.FenceAsync(
                attemptId, leaseToken, ct))
            {
                return;
            }

            var attempt =
                await db.NotePdfGenerationAttempts.SingleAsync(
                    x => x.Id == attemptId, ct);

            var submission =
                await db.NoteSubmissions.SingleAsync(
                    x => x.Id == noteSubmissionId, ct);

            attempt.Status =
                PdfGenerationAttemptStatus.Failed;

            attempt.CompletedAt = DateTimeOffset.UtcNow;
            attempt.ErrorCode = "pdf_generation_failed";
            attempt.LeaseToken = null;
            attempt.LeaseExpiresAt = null;

            submission.Status =
                NoteSubmissionStatus.PdfGenerationFailed;

            submission.PdfGenerationError =
                CreateErrorMessage(exception);

            // Existing GeneratedPdfBlobPath is preserved.

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        catch (Exception updateException)
        {
            logger.LogError(
                updateException,
                "PDF failure could not be persisted. AttemptId: {AttemptId}",
                attemptId);
        }
    }

    private async Task TryDeleteOldDocumentAsync(
        string relativePath)
    {
        try
        {
            await storage.DeleteAsync(
                relativePath,
                CancellationToken.None);
        }
        catch (Exception cleanupException)
        {
            /*
             * Yeni PDF ve veritabanı kaydı
             * başarılı olduğundan eski dosyanın
             * temizlenememesi ana işlemi bozmaz.
             */
            logger.LogWarning(
                cleanupException,
                "Eski oluşturulmuş PDF temizlenemedi. Path: {DocumentPath}",
                relativePath);
        }
    }

    private static string CreateErrorMessage(
        Exception exception)
    {
        const int maximumLength =
            2000;

        var message =
            exception
                .GetBaseException()
                .Message
                .Replace(
                    '\r',
                    ' ')
                .Replace(
                    '\n',
                    ' ')
                .Trim();

        if (string.IsNullOrWhiteSpace(message))
        {
            message =
                "Bilinmeyen PDF üretim hatası.";
        }

        if (message.Length <= maximumLength)
        {
            return message;
        }

        return
            message[..maximumLength];
    }

    private static async Task<byte[]>
        ReadWithLimitAsync(
            Stream source,
            int maximumBytes,
            CancellationToken cancellationToken)
    {
        await using var target =
            new MemoryStream();

        var buffer =
            new byte[81920];

        while (
            target.Length <=
            maximumBytes
        )
        {
            var remaining =
                maximumBytes +
                1L -
                target.Length;

            var requested =
                (int)Math.Min(
                    buffer.Length,
                    remaining);

            if (requested <= 0)
            {
                break;
            }

            var read =
                await source.ReadAsync(
                    buffer.AsMemory(
                        0,
                        requested),
                    cancellationToken);

            if (read == 0)
            {
                break;
            }

            await target.WriteAsync(
                buffer.AsMemory(
                    0,
                    read),
                cancellationToken);
        }

        return target.ToArray();
    }
}
