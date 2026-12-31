export interface Colorizer {
  bold(text: string): string;
  dim(text: string): string;
  cyan(text: string): string;
  green(text: string): string;
  yellow(text: string): string;
  red(text: string): string;
  magenta(text: string): string;
  gray(text: string): string;
}

function wrap(code: string, enabled: boolean): (text: string) => string {
  if (!enabled) return (text: string) => text;
  return (text: string) => `\x1b[${code}m${text}\x1b[0m`;
}

export function createColorizer(noColor = false): Colorizer {
  const envNoColor = Boolean(process.env.NO_COLOR && process.env.NO_COLOR !== '0');
  const isTty = Boolean(process.stdout.isTTY);
  const enabled = !noColor && !envNoColor && isTty;

  return {
    bold: wrap('1', enabled),
    dim: wrap('2', enabled),
    cyan: wrap('36', enabled),
    green: wrap('32', enabled),
    yellow: wrap('33', enabled),
    red: wrap('31', enabled),
    magenta: wrap('35', enabled),
    gray: wrap('90', enabled),
  };
}
