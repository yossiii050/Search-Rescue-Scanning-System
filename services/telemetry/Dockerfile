# Dockerfile of the telemetry service (template: services/hello/Dockerfile). Build context: the repository root.
#   docker build -f services/telemetry/Dockerfile -t sar-telemetry .
# Deployments run the migrations first:  docker run ... sar-telemetry --migrate   (then start the service without the flag).

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY libs/hosting/src/ libs/hosting/src/
COPY libs/messaging/src/ libs/messaging/src/
COPY libs/contracts/src/ libs/contracts/src/
COPY libs/authorization/src/ libs/authorization/src/
COPY contracts/schemas/ contracts/schemas/
COPY services/telemetry/src/ services/telemetry/src/
RUN dotnet restore services/telemetry/src/Sar.Telemetry.Api/Sar.Telemetry.Api.csproj
RUN dotnet publish services/telemetry/src/Sar.Telemetry.Api/Sar.Telemetry.Api.csproj \
    --configuration Release --no-restore --output /app /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Sar.Telemetry.Api.dll"]
