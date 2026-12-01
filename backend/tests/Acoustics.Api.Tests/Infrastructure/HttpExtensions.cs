using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Acoustics.Api.Tests.Infrastructure;

public static class HttpExtensions
{
    /// <summary>Asserts the status code (showing the body on failure) and parses the JSON body.</summary>
    public static async Task<JsonNode?> ExpectAsync(this HttpResponseMessage response, HttpStatusCode expected)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == expected, $"Expected {(int)expected}, got {(int)response.StatusCode}: {body}");
        return body.Length == 0 ? null : JsonNode.Parse(body);
    }

    public static Task<HttpResponseMessage> PatchAsJsonAsync<T>(this HttpClient client, string url, T body) =>
        client.PatchAsync(url, JsonContent.Create(body));

    /// <summary>The error codes in a 422 validation ProblemDetails.</summary>
    public static IEnumerable<string> ErrorCodes(this JsonNode? problem) =>
        problem!["errors"]!.AsArray().Select(e => e!["code"]!.GetValue<string>());
}
