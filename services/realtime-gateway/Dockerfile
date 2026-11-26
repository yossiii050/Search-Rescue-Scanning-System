# Dockerfile of the realtime-gateway service (template: services/hello/Dockerfile). Build context: the repository root.
#   docker build -f services/realtime-gateway/Dockerfile -t sar-realtime-gateway .

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY libs/hosting/src/ libs/hosting/src/
COPY libs/messaging/src/ libs/messaging/src/
COPY libs/contracts/src/ libs/contracts/src/
COPY libs/authorization/src/ libs/authorization/src/
COPY services/realtime-gateway/src/ services/realtime-gateway/src/
RUN dotnet restore services/realtime-gateway/src/Sar.RealtimeGateway.Api/Sar.RealtimeGateway.Api.csproj
RUN dotnet publish services/realtime-gateway/src/Sar.RealtimeGateway.Api/Sar.RealtimeGateway.Api.csproj \
    --configuration Release --no-restore --output /app /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Sar.RealtimeGateway.Api.dll"]
