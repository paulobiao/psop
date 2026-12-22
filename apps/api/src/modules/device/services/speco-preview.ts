import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

export class SpecoPreviewDto {
  @IsUUID() siteId!: string;
  @Matches(/^[a-zA-Z0-9._-]{1,96}$/) serial!: string;
  @IsInt() @Min(1) @Max(65535) port!: number;
  @IsString() @Matches(/^[^\x00-\x1f]{1,64}$/) username!: string;
  @IsString() @MinLength(1) @MaxLength(16) password!: string;
}

const messages: Record<string, string> = {
  SITE: 'Select the configured recorder site or check the gateway site binding.',
  TARGET: 'Port or address does not match the local gateway configuration.',
  LOCKED: 'Recorder cooldown active. Wait before using the recorder again.',
  LOGIN: 'Login failed. Check the read-only account before trying again.',
  SERIAL: 'Serial missing or different. Inventory withheld.',
  INCOMPLETE: 'Recorder identity or channel list unavailable.',
};
let next = 0;
let busy = false;

export async function previewSpeco(input: SpecoPreviewDto, recorders: string[]) {
  if (busy || Date.now() < next) throw new BadRequestException('Please wait 30 seconds between checks.');
  const script = ['../gateway', 'apps/gateway'].map(dir => resolve(dir, 'speco_preview.py')).find(p => existsSync(p));
  const failed = () => new ServiceUnavailableException('Speco preview unavailable. Check the local gateway and Python runtime.');
  if (!script) throw failed();
  busy = true;
  next = Date.now() + 30000;
  try {
    const output = await new Promise<string>((ok, reject) => {
      const child = execFile('python3', ['-B', script], {
        timeout: 45000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: process.env.HOME, PSOP_SPECO_CONFIG_DIR: resolve(script, '..') },
      }, (err, stdout) => err ? reject(failed()) : ok(stdout));
      child.stdin?.on('error', () => { /* execFile reports process failure */ });
      child.stdin?.end(JSON.stringify({ siteId: input.siteId, port: input.port,
        serial: input.serial, username: input.username, password: input.password, recorders }));
    });
    const value = JSON.parse(output) as { error?: string; report?: object; existing?: boolean };
    if (value.error && Object.hasOwn(messages, value.error)) throw new BadRequestException(messages[value.error]);
    if (!value.report) throw failed();
    return { report: value.report, existing: value.existing === true };
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw failed();
  } finally {
    busy = false;
  }
}
