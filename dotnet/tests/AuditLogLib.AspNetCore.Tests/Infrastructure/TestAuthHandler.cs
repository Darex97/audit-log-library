using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>
    /// Lazna autentifikacija: korisnik je vrednost zaglavlja X-Test-User (claim NameIdentifier), bez
    /// zaglavlja zahtev je anoniman. Tako test proverava da UserId dolazi sa servera, ne iz unosa.
    /// </summary>
    public class TestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string SchemeName = "Test";

        public const string UserHeader = "X-Test-User";

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var userId = Request.Headers[UserHeader].ToString();
            if (string.IsNullOrEmpty(userId))
            {
                var anonymous = AuthenticateResult.NoResult();
                return Task.FromResult(anonymous);
            }

            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId)], SchemeName);
            var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName);
            var result = AuthenticateResult.Success(ticket);
            return Task.FromResult(result);
        }
    }
}
