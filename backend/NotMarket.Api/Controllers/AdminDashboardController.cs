using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Contracts;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Controllers;

[ApiController]
[Route("api/admin/dashboard")]
[Authorize(Policy = "AdminOnly")]
public sealed class AdminDashboardController(AppDbContext db,
    NotMarket.Api.Services.AccountPartitionService accountPartitions)
    : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<DashboardSummaryDto>> Get(
        CancellationToken cancellationToken)
    {
        var totalUsers = await accountPartitions.UsersFor(false).CountAsync(cancellationToken);
        var activeUsers = await accountPartitions.UsersFor(false).CountAsync(
            x => x.Status == AccountStatus.Active,
            cancellationToken);

        var pendingVerifications =
            await accountPartitions.VerificationsFor(false).CountAsync(
                x => x.Status == VerificationStatus.Pending,
                cancellationToken);

        var pendingNoteReviews =
            await accountPartitions.SubmissionsFor(false).CountAsync(
                x => x.Status == NoteSubmissionStatus.ManualReview ||
                     x.Status == NoteSubmissionStatus.AiReview,
                cancellationToken);

        var approvedNotes =
            await accountPartitions.SubmissionsFor(false).CountAsync(
                x => x.Status == NoteSubmissionStatus.Approved,
                cancellationToken);

        // Resolve both the actor and the actual target; an admin can act on
        // a test account, so filtering only the actor would leak test activity.
        // Unknown/deleted targets remain in the full admin audit log, but
        // cannot be attributed to the real-student dashboard safely.
        var realUsers = accountPartitions.UsersFor(false);
        var realVerifications = accountPartitions.VerificationsFor(false);
        var realSubmissions = accountPartitions.SubmissionsFor(false);
        var realRequests = accountPartitions.RequestsFor(false);
        var realOrders = accountPartitions.OrdersFor(false);
        var realPayments = accountPartitions.PaymentsFor(false);
        var realComplaints = accountPartitions.ComplaintsFor(false);

        var recent = await db.AuditLogs
            .Where(log =>
                (log.ActorUserId == null || db.Users.Any(actor =>
                    actor.Id == log.ActorUserId &&
                    (actor.Role == UserRole.Admin ||
                     (actor.Role == UserRole.Student && actor.IsTestAccount == false)))) &&
                ((log.EntityType == nameof(ApplicationUser) &&
                    realUsers.Any(x => x.Id.ToString() == log.EntityId)) ||
                 (log.EntityType == nameof(StudentVerification) &&
                    realVerifications.Any(x => x.Id.ToString() == log.EntityId)) ||
                 (log.EntityType == nameof(NoteSubmission) &&
                    realSubmissions.Any(x => x.Id.ToString() == log.EntityId)) ||
                 (log.EntityType == nameof(NoteRequest) &&
                    realRequests.Any(x => x.Id.ToString() == log.EntityId)) ||
                 (log.EntityType == nameof(Order) &&
                    realOrders.Any(x => x.Id.ToString() == log.EntityId)) ||
                 (log.EntityType == nameof(Payment) &&
                    realPayments.Any(x => x.Id.ToString() == log.EntityId)) ||
                 (log.EntityType == nameof(Complaint) &&
                    realComplaints.Any(x => x.Id.ToString() == log.EntityId))))
            .OrderByDescending(x => x.CreatedAt)
            .Take(8)
            .Select(x => new RecentActivityDto(
                x.Action,
                x.EntityType,
                x.EntityId,
                x.CreatedAt))
            .ToListAsync(cancellationToken);

        return Ok(new DashboardSummaryDto(
            totalUsers,
            activeUsers,
            pendingVerifications,
            pendingNoteReviews,
            approvedNotes,
            TotalRevenue: 0,
            recent));
    }
}
