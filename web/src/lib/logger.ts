import { collectDiagnosticLogs, writeClientLog } from './playerBackend';

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: string;
  level: LogLevel;
  scope: string;
  message: string;
}

const MAX_BUFFER = 120;
const ringBuffer: LogEntry[] = [];

export function sanitizeLogText(input: string): string {
  return input
    .replace(/(api_key|token|password|pw)=([^&\s"']+)/gi, '$1=***')
    .replace(/Token="[^"]*"/gi, 'Token="***"')
    .replace(/(https?:\/\/[^/\s]+\/)([^/\s]+)(\/api\/v2\/)/gi, '$1***$3');
}

export function logClientEvent(level: LogLevel, scope: string, message: string): void {
  const safeMsg = sanitizeLogText(message).slice(0, 600);
  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    scope,
    message: safeMsg,
  };
  ringBuffer.push(entry);
  if (ringBuffer.length > MAX_BUFFER) {
    ringBuffer.shift();
  }
  void writeClientLog(level, scope, safeMsg);
}

export function getRecentClientLogs(): LogEntry[] {
  return [...ringBuffer];
}

let globalHooksInstalled = false;

export function installGlobalErrorLogger(): void {
  if (globalHooksInstalled || typeof window === 'undefined') return;
  globalHooksInstalled = true;

  window.addEventListener('error', (ev) => {
    logClientEvent(
      'error',
      'window',
      `${ev.message || 'Uncaught error'} (${ev.filename || ''}:${ev.lineno || 0})`
    );
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason =
      ev.reason instanceof Error
        ? `${ev.reason.name}: ${ev.reason.message}`
        : String(ev.reason || 'Unhandled promise rejection');
    logClientEvent('error', 'promise', reason);
  });

  window.addEventListener('offline', () => {
    logClientEvent('warn', 'network', 'Device went offline (navigator.onLine=false)');
  });

  window.addEventListener('online', () => {
    logClientEvent('info', 'network', 'Device came back online');
  });
}

export async function exportFullDiagnosticBundle(extraJson?: unknown): Promise<{
  savedPath: string;
  text: string;
}> {
  const native = await collectDiagnosticLogs();
  const recentText = ringBuffer
    .slice(-50)
    .map((e) => `[${e.ts}] [${e.level.toUpperCase()}] [${e.scope}] ${e.message}`)
    .join('\n');
  const sections = [
    native?.text || '(non-Tauri runtime)',
    '=== Recent Frontend Memory Buffer ===',
    recentText || '(empty)',
  ];
  if (extraJson) {
    sections.push('=== Client Probe JSON ===');
    sections.push(sanitizeLogText(JSON.stringify(extraJson, null, 2)));
  }
  return {
    savedPath: native?.saved_path || '',
    text: sections.join('\n\n'),
  };
}
