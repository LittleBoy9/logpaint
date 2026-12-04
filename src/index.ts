// ─── ANSI Color Map ──────────────────────────────────────────────

const COLORS: Record<string, string> = {
  reset: '\x1b[0m',
  black: '\x1b[30m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  brightBlack: '\x1b[90m',
  brightRed: '\x1b[91m',
  brightGreen: '\x1b[92m',
  brightYellow: '\x1b[93m',
  brightBlue: '\x1b[94m',
  brightMagenta: '\x1b[95m',
  brightCyan: '\x1b[96m',
  brightWhite: '\x1b[97m',
};

// ─── Types ───────────────────────────────────────────────────────

export type ANSIColor =
  | 'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white'
  | 'brightBlack' | 'brightRed' | 'brightGreen' | 'brightYellow'
  | 'brightBlue' | 'brightMagenta' | 'brightCyan' | 'brightWhite';

export type OutputStream = 'stdout' | 'stderr';

export interface LevelConfig {
  color: ANSIColor;
  prefix?: string;
  priority?: number;
  /** Where this level is written. Default: 'stderr' for priority 2 (warn) and above, else 'stdout'. */
  stream?: OutputStream;
}

type DefaultLevel = 'debug' | 'info' | 'success' | 'warn' | 'error';

export interface LoggerConfig<T extends string = never> {
  timestamp?: boolean;
  minLevel?: DefaultLevel | T;
  levels?: Record<T, ANSIColor | LevelConfig>;
  /**
   * Colored output. `'auto'` (default) colors a stream only when it's a terminal,
   * and honours FORCE_COLOR, NO_COLOR, NODE_DISABLE_COLORS and TERM=dumb.
   * `true` / `false` force it on or off.
   */
  colors?: boolean | 'auto';
}

export type LogFunction = (...args: unknown[]) => void;

export type Logger<T extends string = never> = Record<DefaultLevel | T, LogFunction> & {
  setLevel: (level: DefaultLevel | T) => void;
};

// ─── Default Levels ──────────────────────────────────────────────

interface ResolvedLevel {
  color: ANSIColor;
  prefix: string;
  priority: number;
  stream: OutputStream;
}

/** Levels at this priority or higher go to stderr unless they say otherwise. */
const STDERR_PRIORITY = 2;

const DEFAULT_LEVELS: Record<DefaultLevel, ResolvedLevel> = {
  debug:   { color: 'magenta', prefix: 'DEBUG',   priority: 0, stream: 'stdout' },
  info:    { color: 'cyan',    prefix: 'INFO',    priority: 1, stream: 'stdout' },
  success: { color: 'green',   prefix: 'SUCCESS', priority: 1, stream: 'stdout' },
  warn:    { color: 'yellow',  prefix: 'WARN',    priority: 2, stream: 'stderr' },
  error:   { color: 'red',     prefix: 'ERROR',   priority: 3, stream: 'stderr' },
};

// ─── Helpers ─────────────────────────────────────────────────────

function formatTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function resolveLevel(name: string, value: ANSIColor | LevelConfig): ResolvedLevel {
  if (typeof value === 'string') {
    return { color: value, prefix: name.toUpperCase(), priority: 1, stream: 'stdout' };
  }
  const priority = value.priority ?? 1;
  return {
    color: value.color,
    prefix: value.prefix ?? name.toUpperCase(),
    priority,
    stream: value.stream ?? (priority >= STDERR_PRIORITY ? 'stderr' : 'stdout'),
  };
}

/**
 * Whether to color output written to `stream`. Precedence: explicit option,
 * FORCE_COLOR, NO_COLOR / NODE_DISABLE_COLORS, TERM=dumb, then "is it a TTY".
 */
interface ProcessLike {
  env?: Record<string, string | undefined>;
  stdout?: { isTTY?: boolean };
  stderr?: { isTTY?: boolean };
}

function shouldColor(option: boolean | 'auto', stream: OutputStream): boolean {
  if (option === true || option === false) return option;
  // Read via globalThis so the package needs no Node type definitions.
  const process = (globalThis as { process?: ProcessLike }).process;
  if (!process) return false;

  const env = process.env ?? {};
  if (env.FORCE_COLOR !== undefined) {
    return env.FORCE_COLOR !== '0' && env.FORCE_COLOR.toLowerCase() !== 'false';
  }
  if (env.NO_COLOR || env.NODE_DISABLE_COLORS) return false;
  if (env.TERM === 'dumb') return false;

  const target = stream === 'stderr' ? process.stderr : process.stdout;
  return Boolean(target && target.isTTY);
}

// ─── createLogger ────────────────────────────────────────────────

export function createLogger<T extends string = never>(
  config?: LoggerConfig<T>
): Logger<T> {
  const { timestamp = false, minLevel, levels: userLevels, colors = 'auto' } = config ?? {};

  // Decided once per stream: piping stdout to a file shouldn't strip colors from
  // errors still shown in the terminal, and vice versa.
  const useColor: Record<OutputStream, boolean> = {
    stdout: shouldColor(colors, 'stdout'),
    stderr: shouldColor(colors, 'stderr'),
  };

  const allLevels: Record<string, ResolvedLevel> = { ...DEFAULT_LEVELS };

  if (userLevels) {
    for (const [name, value] of Object.entries<ANSIColor | LevelConfig>(userLevels)) {
      allLevels[name] = resolveLevel(name, value);
    }
  }

  let currentMinPriority = minLevel ? (allLevels[minLevel]?.priority ?? 0) : -1;

  const logger = {} as Logger<T>;

  for (const [name, level] of Object.entries(allLevels)) {
    (logger as Record<string, LogFunction>)[name] = (...args: unknown[]) => {
      if (level.priority < currentMinPriority) return;

      const color = useColor[level.stream];
      const colorCode = color ? (COLORS[level.color] ?? '') : '';
      const reset = color ? COLORS.reset : '';
      const dim = color ? COLORS.brightBlack : '';

      const parts: string[] = [];

      if (timestamp) {
        parts.push(`${dim}${formatTimestamp()}${reset}`);
      }

      parts.push(`${colorCode}[${level.prefix}]${reset}`);
      parts.push(args.map(String).join(' '));

      const line = parts.join(' ');
      // Through console (not process.stdout.write) so tools that capture console
      // output keep working; console.warn/error write to stderr.
      if (level.stream === 'stderr') {
        (name === 'warn' ? console.warn : console.error)(line);
      } else {
        console.log(line);
      }
    };
  }

  logger.setLevel = (level: DefaultLevel | T) => {
    currentMinPriority = allLevels[level as string]?.priority ?? 0;
  };

  return logger;
}
