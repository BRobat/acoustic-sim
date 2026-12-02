using System.Net;
using System.Net.Http.Json;
using Acoustics.Api.Auth;
using Acoustics.Api.Tests.Infrastructure;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Acoustics.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class AuthTests(ApiFactory factory)
{
    private HttpClient NoRedirectClient() =>
        factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });

    [Fact]
    public async Task Me_returns_401_when_not_signed_in()
    {
        using var anonymous = factory.CreateClient();
        await (await anonymous.GetAsync("/auth/me")).ExpectAsync(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Me_returns_the_signed_in_user()
    {
        var (client, userId) = await factory.CreateUserClientAsync();
        var me = await (await client.GetAsync("/auth/me")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal(userId.ToString(), me!["id"]!.GetValue<string>());
        Assert.Equal("Test User", me["displayName"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("/api/materials")]
    [InlineData("/api/rooms")]
    public async Task Api_answers_401_not_a_redirect_when_not_signed_in(string url)
    {
        using var anonymous = NoRedirectClient();
        await (await anonymous.GetAsync(url)).ExpectAsync(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Login_redirects_to_google_with_our_callback()
    {
        using var anonymous = NoRedirectClient();
        var response = await anonymous.GetAsync("/auth/login?returnUrl=/rooms");

        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        var location = response.Headers.Location!.ToString();
        Assert.StartsWith("https://accounts.google.com/", location);
        Assert.Contains("client_id=" + Uri.EscapeDataString(ApiFactory.GoogleClientId), location);
        Assert.Contains("redirect_uri=" + Uri.EscapeDataString("http://localhost/signin-google"), location);
        // The correlation cookie protects the round trip to Google against forged callbacks.
        Assert.Contains(response.Headers.GetValues("Set-Cookie"), c => c.StartsWith(".AspNetCore.Correlation.", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("/rooms/42?tab=results", "/rooms/42?tab=results")]
    [InlineData(null, "/")]
    [InlineData("", "/")]
    [InlineData("https://evil.example/", "/")]
    [InlineData("//evil.example/", "/")]
    [InlineData("/\\evil.example/", "/")]
    public void Return_url_must_stay_on_our_site(string? input, string expected) =>
        Assert.Equal(expected, AuthEndpoints.SafeReturnUrl(input));

    [Fact]
    public async Task Logout_clears_the_auth_cookie()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var response = await client.PostAsync("/auth/logout", null);

        await response.ExpectAsync(HttpStatusCode.NoContent);
        Assert.Contains(response.Headers.GetValues("Set-Cookie"),
            c => c.StartsWith(AuthSetup.AuthCookieName + "=;", StringComparison.Ordinal) && c.Contains("expires=Thu, 01 Jan 1970"));
    }

    [Fact]
    public async Task Mutation_without_xsrf_header_is_rejected()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        client.DefaultRequestHeaders.Remove("X-XSRF-TOKEN");

        var problem = await (await client.PostAsJsonAsync("/api/materials", TestData.Material()))
            .ExpectAsync(HttpStatusCode.BadRequest);
        Assert.Equal("https://acoustic-sim/errors/antiforgery", problem!["type"]!.GetValue<string>());
    }

    [Fact]
    public async Task Xsrf_token_of_another_user_is_rejected()
    {
        var (alice, _) = await factory.CreateUserClientAsync();
        var (bob, _) = await factory.CreateUserClientAsync();
        bob.DefaultRequestHeaders.Remove("X-XSRF-TOKEN");
        bob.DefaultRequestHeaders.Add("X-XSRF-TOKEN", alice.DefaultRequestHeaders.GetValues("X-XSRF-TOKEN").Single());

        await (await bob.PostAsJsonAsync("/api/materials", TestData.Material())).ExpectAsync(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Anonymous_mutation_gets_401_before_the_csrf_check()
    {
        using var anonymous = NoRedirectClient();
        await (await anonymous.PostAsJsonAsync("/api/materials", TestData.Material())).ExpectAsync(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task First_google_sign_in_creates_the_user_and_later_ones_update_it()
    {
        var subject = $"google-{Guid.NewGuid():N}";

        await using var scope = factory.Services.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<IUserProvisioning>();
        var first = await users.UpsertGoogleUserAsync(subject, "old@example.test", "Old Name", CancellationToken.None);
        var second = await users.UpsertGoogleUserAsync(subject, "new@example.test", "New Name", CancellationToken.None);
        var other = await users.UpsertGoogleUserAsync(subject + "-other", "x@example.test", "Other", CancellationToken.None);

        Assert.Equal(first, second);
        Assert.NotEqual(first, other);

        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add(TestAuthHandler.Header, first.ToString());
        var me = await (await client.GetAsync("/auth/me")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal("new@example.test", me!["email"]!.GetValue<string>());
        Assert.Equal("New Name", me["displayName"]!.GetValue<string>());
    }
}
