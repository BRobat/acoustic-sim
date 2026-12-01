using System.Net;
using Acoustics.Api.Tests.Infrastructure;

namespace Acoustics.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class AuthTests(ApiFactory factory)
{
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
    public async Task Api_requires_a_signed_in_user(string url)
    {
        using var anonymous = factory.CreateClient();
        await (await anonymous.GetAsync(url)).ExpectAsync(HttpStatusCode.Unauthorized);
    }
}
