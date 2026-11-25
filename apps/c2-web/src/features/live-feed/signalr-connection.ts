import { HttpTransportType, HubConnectionBuilder, LogLevel } from '@microsoft/signalr';

/**
 * Minimal subset of `@microsoft/signalr`'s `HubConnection` used by `HubFeed`.
 * Kept internal to `features/live-feed` so unit and contract tests can inject a fake hub.
 */
export interface HubConnectionLike {
  start(): Promise<void>;
  stop(): Promise<void>;
  invoke<T = unknown>(methodName: string, ...args: unknown[]): Promise<T>;
  on(methodName: string, handler: (...args: unknown[]) => void): void;
  off(methodName: string, handler: (...args: unknown[]) => void): void;
  onclose(callback: (error?: Error) => void): void;
}

export type HubConnectionFactory = (hubUrl: string) => HubConnectionLike;

/**
 * Create a real SignalR connection to `/hubs/c2` over WebSockets (ICD-002 section 2).
 * Automatic reconnect is intentionally NOT enabled on the SignalR builder: `HubFeed` manages
 * reconnection with the ICD-002 section 1.1 backoff policy and full stream resync.
 */
export function createSignalRConnection(
  hubUrl: string,
  getAccessToken?: () => string | undefined | Promise<string | undefined>,
): HubConnectionLike {
  const connection = new HubConnectionBuilder()
    .withUrl(hubUrl, {
      transport: HttpTransportType.WebSockets,
      ...(getAccessToken
        ? {
            accessTokenFactory: async () => (await getAccessToken()) ?? '',
          }
        : {}),
    })
    .configureLogging(LogLevel.Warning)
    .build();

  return {
    start: () => connection.start(),
    stop: () => connection.stop(),
    invoke: <T = unknown>(methodName: string, ...args: unknown[]) =>
      connection.invoke<T>(methodName, ...args),
    on: (methodName, handler) => connection.on(methodName, handler),
    off: (methodName, handler) => connection.off(methodName, handler),
    onclose: (callback) => connection.onclose(callback),
  };
}
