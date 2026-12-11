using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace NotMarket.Api.Services;

/// <summary>
/// Rejects unknown or unclassified student accounts
/// before marketplace and transactional actions execute.
/// </summary>
public sealed class StudentPartitionFilter(
    AccountPartitionService partitions) : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(
        ActionExecutingContext context,
        ActionExecutionDelegate next)
    {
        var user = context.HttpContext.User;

        if (!Guid.TryParse(
            user.FindFirstValue(ClaimTypes.NameIdentifier),
            out var userId))
        {
            context.Result = new UnauthorizedResult();
            return;
        }

        var partition =
            await partitions.ResolveStudentPartitionAsync(
                userId,
                context.HttpContext.RequestAborted);

        if (partition is null)
        {
            context.Result = new ForbidResult();
            return;
        }

        await next();
    }
}
