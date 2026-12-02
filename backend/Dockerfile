# Multi-stage build: compile with the full SDK image, run on the small ASP.NET runtime image.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Directory.Build.props Acoustics.sln ./
COPY src/Acoustics.Domain/Acoustics.Domain.csproj src/Acoustics.Domain/
COPY src/Acoustics.Solvers/Acoustics.Solvers.csproj src/Acoustics.Solvers/
COPY src/Acoustics.Infrastructure/Acoustics.Infrastructure.csproj src/Acoustics.Infrastructure/
COPY src/Acoustics.Api/Acoustics.Api.csproj src/Acoustics.Api/
# Restoring before copying the code lets Docker cache the packages layer between builds.
RUN dotnet restore src/Acoustics.Api/Acoustics.Api.csproj
COPY src/ src/
RUN dotnet publish src/Acoustics.Api/Acoustics.Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app ./
# Blobs and cookie-encryption keys live on volumes (see docker-compose.yml).
RUN mkdir -p /app/data/blobs /app/data/keys && chown -R app:app /app/data
USER app
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Acoustics.Api.dll"]
