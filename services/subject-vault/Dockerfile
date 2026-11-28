# Dockerfile of the subject-vault service (template: services/telemetry/Dockerfile). Build context: the repository root.
#   docker build -f services/subject-vault/Dockerfile -t sar-subject-vault .
# Deployments run the migrations first:  docker run ... sar-subject-vault --migrate   (then start the service without the flag).

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY libs/hosting/src/ libs/hosting/src/
COPY libs/messaging/src/ libs/messaging/src/
COPY libs/contracts/src/ libs/contracts/src/
COPY libs/authorization/src/ libs/authorization/src/
COPY services/subject-vault/src/ services/subject-vault/src/
RUN dotnet restore services/subject-vault/src/Sar.SubjectVault.Api/Sar.SubjectVault.Api.csproj
RUN dotnet publish services/subject-vault/src/Sar.SubjectVault.Api/Sar.SubjectVault.Api.csproj \
    --configuration Release --no-restore --output /app /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Sar.SubjectVault.Api.dll"]
