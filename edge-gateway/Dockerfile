# Edge gateway (YARP) container image (docs/conventions/dotnet.md, ADR-0012 section 6).
# Build context: repository root:
#   docker build -f edge-gateway/Dockerfile -t sar-edge-gateway .

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY libs/hosting/src/Sar.Hosting/ libs/hosting/src/Sar.Hosting/
COPY edge-gateway/src/ edge-gateway/src/
RUN dotnet restore edge-gateway/src/Sar.EdgeGateway.Api/Sar.EdgeGateway.Api.csproj
RUN dotnet publish edge-gateway/src/Sar.EdgeGateway.Api/Sar.EdgeGateway.Api.csproj \
    --configuration Release --no-restore --output /app /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Sar.EdgeGateway.Api.dll"]
