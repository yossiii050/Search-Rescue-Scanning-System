# Dockerfile of the simulator service (template: services/hello/Dockerfile). Build context: the repository root.
#   docker build -f simulator/Dockerfile -t sar-simulator .

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY libs/hosting/src/ libs/hosting/src/
COPY libs/messaging/src/ libs/messaging/src/
COPY libs/contracts/src/ libs/contracts/src/
COPY libs/authorization/src/ libs/authorization/src/
COPY simulator/src/ simulator/src/
RUN dotnet restore simulator/src/Sar.Simulator.Api/Sar.Simulator.Api.csproj
RUN dotnet publish simulator/src/Sar.Simulator.Api/Sar.Simulator.Api.csproj \
    --configuration Release --no-restore --output /app /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Sar.Simulator.Api.dll"]
