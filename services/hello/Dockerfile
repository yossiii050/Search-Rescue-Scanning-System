# Dockerfile template for a .NET service (docs/conventions/dotnet.md, S2-03).
# Build context: the repository root, because services use shared libraries and the root
# Directory.*.props and global.json:
#   docker build -f services/hello/Dockerfile -t sar-hello .
# To create a service: copy this file, replace "hello" and "Hello", and copy every libs/<lib>/src
# folder the service references.

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY libs/hosting/src/Sar.Hosting/ libs/hosting/src/Sar.Hosting/
COPY services/hello/src/ services/hello/src/
RUN dotnet restore services/hello/src/Sar.Hello.Api/Sar.Hello.Api.csproj
RUN dotnet publish services/hello/src/Sar.Hello.Api/Sar.Hello.Api.csproj \
    --configuration Release --no-restore --output /app /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /app .
# Non-root user of the base image. Configuration comes from environment variables (Sar__Section__Key),
# never from files in the image; required keys are listed in the service README.
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Sar.Hello.Api.dll"]
