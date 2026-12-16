using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

/// <summary>
/// Central account-partition queries.
/// Unclassified accounts are excluded from both partitions.
/// </summary>
public sealed class AccountPartitionService(AppDbContext db)
{
    public Task<bool?> ResolveStudentPartitionAsync(
        Guid userId,
        CancellationToken cancellationToken = default)
    {
        return db.Users
            .AsNoTracking()
            .Where(x =>
                x.Id == userId &&
                x.Role == UserRole.Student &&
                x.Status == AccountStatus.Active)
            .Select(x => x.IsTestAccount)
            .SingleOrDefaultAsync(cancellationToken);
    }

    public async Task<bool> CanInteractAsync(
        Guid actorId,
        Guid targetId,
        CancellationToken cancellationToken = default)
    {
        var partition = await ResolveStudentPartitionAsync(
            actorId, cancellationToken);

        if (partition is not bool value)
            return false;

        return await db.Users.AnyAsync(x =>
            x.Id == targetId &&
            x.Role == UserRole.Student &&
            x.IsTestAccount == value,
            cancellationToken);
    }


    // Resolve the partition from the database, not JWT
    // claims or client-provided account classification.

    public IQueryable<ApplicationUser> UsersForStudent(
        Guid? actorId)
    {
        var actor = db.Users.Where(x =>
            x.Id == actorId &&
            x.Role == UserRole.Student &&
            x.Status == AccountStatus.Active &&
            x.IsTestAccount != null);

        return db.Users.Where(x =>
            x.Role == UserRole.Student &&
            x.IsTestAccount != null &&
            actor.Any(a =>
                a.IsTestAccount == x.IsTestAccount));
    }

    public IQueryable<NoteRequest> RequestsForStudent(
        Guid? actorId)
    {
        var users = UsersForStudent(actorId);

        return db.NoteRequests.Where(x =>
            users.Any(u => u.Id == x.BuyerId));
    }

    public IQueryable<NoteSubmission> SubmissionsForStudent(
        Guid? actorId)
    {
        var users = UsersForStudent(actorId);
        var requests = RequestsForStudent(actorId);

        return db.NoteSubmissions.Where(x =>
            users.Any(u => u.Id == x.SellerId) &&
            requests.Any(r => r.Id == x.RequestId));
    }

    public IQueryable<NoteSubmissionAttempt> AttemptsForStudent(
        Guid? actorId)
    {
        var users = UsersForStudent(actorId);
        var requests = RequestsForStudent(actorId);
        var submissions = SubmissionsForStudent(actorId);

        return db.NoteSubmissionAttempts.Where(x =>
            users.Any(u => u.Id == x.SellerId) &&
            requests.Any(r => r.Id == x.RequestId) &&
            (x.SubmissionId == null ||
             submissions.Any(s =>
                 s.Id == x.SubmissionId &&
                 s.RequestId == x.RequestId &&
                 s.SellerId == x.SellerId)));
    }

    public IQueryable<Order> OrdersForStudent(
        Guid? actorId)
    {
        var users = UsersForStudent(actorId);
        var submissions = SubmissionsForStudent(actorId);

        return db.Orders.Where(x =>
            users.Any(u => u.Id == x.BuyerId) &&
            users.Any(u => u.Id == x.SellerId) &&
            submissions.Any(s =>
                s.Id == x.NoteSubmissionId &&
                s.SellerId == x.SellerId));
    }

    public IQueryable<Payment> PaymentsForStudent(
        Guid? actorId)
    {
        var orders = OrdersForStudent(actorId);

        return db.Payments.Where(x =>
            orders.Any(o => o.Id == x.OrderId));
    }

    public IQueryable<StudentVerification> VerificationsForStudent(
        Guid? actorId)
    {
        var users = UsersForStudent(actorId);

        return db.StudentVerifications.Where(x =>
            users.Any(u => u.Id == x.UserId));
    }

    public IQueryable<Complaint> ComplaintsForStudent(
        Guid? actorId)
    {
        var users = UsersForStudent(actorId);

        return db.Complaints.Where(x =>
            users.Any(u => u.Id == x.UserId));
    }

    public IQueryable<ApplicationUser> UsersFor(bool isTestAccount)
        => db.Users.Where(x =>
            x.Role == UserRole.Student &&
            x.IsTestAccount == isTestAccount);

    public IQueryable<NoteRequest> RequestsFor(bool isTestAccount)
    {
        var users = UsersFor(isTestAccount);

        return db.NoteRequests.Where(x =>
            users.Any(u => u.Id == x.BuyerId));
    }

    public IQueryable<NoteSubmission> SubmissionsFor(bool isTestAccount)
    {
        var users = UsersFor(isTestAccount);
        var requests = RequestsFor(isTestAccount);

        return db.NoteSubmissions.Where(x =>
            users.Any(u => u.Id == x.SellerId) &&
            requests.Any(r => r.Id == x.RequestId));
    }

    public IQueryable<NoteSubmissionAttempt> AttemptsFor(bool isTestAccount)
    {
        var users = UsersFor(isTestAccount);
        var requests = RequestsFor(isTestAccount);
        var submissions = SubmissionsFor(isTestAccount);

        return db.NoteSubmissionAttempts.Where(x =>
            users.Any(u => u.Id == x.SellerId) &&
            requests.Any(r => r.Id == x.RequestId) &&
            (x.SubmissionId == null ||
             submissions.Any(s =>
                 s.Id == x.SubmissionId &&
                 s.RequestId == x.RequestId &&
                 s.SellerId == x.SellerId)));
    }

    public IQueryable<Order> OrdersFor(bool isTestAccount)
    {
        var users = UsersFor(isTestAccount);
        var submissions = SubmissionsFor(isTestAccount);

        return db.Orders.Where(x =>
            users.Any(u => u.Id == x.BuyerId) &&
            users.Any(u => u.Id == x.SellerId) &&
            submissions.Any(s =>
                s.Id == x.NoteSubmissionId &&
                s.SellerId == x.SellerId));
    }

    public IQueryable<Payment> PaymentsFor(bool isTestAccount)
    {
        var orders = OrdersFor(isTestAccount);

        return db.Payments.Where(x =>
            orders.Any(o => o.Id == x.OrderId));
    }

    public IQueryable<StudentVerification> VerificationsFor(
        bool isTestAccount)
    {
        var users = UsersFor(isTestAccount);

        return db.StudentVerifications.Where(x =>
            users.Any(u => u.Id == x.UserId));
    }

    public IQueryable<Complaint> ComplaintsFor(bool isTestAccount)
    {
        var users = UsersFor(isTestAccount);

        return db.Complaints.Where(x =>
            users.Any(u => u.Id == x.UserId));
    }
}
