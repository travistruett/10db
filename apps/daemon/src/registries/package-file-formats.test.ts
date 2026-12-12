import { describe, expect, it } from 'vitest';
import { NAMED_FORMATS, type FolderContext } from './package-file-formats';

function reading(name: string, text: string, folder: Partial<FolderContext> = {}) {
  const context: FolderContext = { npmRegistryNamed: false, usesNext: false, ...folder };
  const formats = NAMED_FORMATS.filter((format) => format.matches(name));
  return {
    hosts: formats.flatMap((format) => format.hosts(text, context)),
    downloads: formats.flatMap((format) => format.downloads(text)),
  };
}

describe('files named by pattern', () => {
  it('reads a Dockerfile: registry families in, stages, scratch and unset ARGs out, curl shown not allowed', () => {
    const found = reading(
      'api.Dockerfile',
      [
        'ARG BASE=ghcr.io/acme/base:1',
        'ARG UNSET',
        'FROM --platform=linux/amd64 node:22 AS build',
        'FROM build AS test',
        'FROM scratch',
        'FROM ${UNSET}',
        'FROM ${BASE}',
        'FROM quay.io/org/img',
        'FROM mcr.microsoft.com/dotnet/sdk:9',
        'RUN apt-get update \\',
        '  && curl -fsSL https://deb.nodesource.com/setup_22.x | bash',
      ].join('\n'),
    );
    expect(found.hosts).toEqual([
      'auth.docker.io',
      'registry-1.docker.io',
      'production.cloudflare.docker.com',
      'production.cloudfront.docker.com',
      'ghcr.io',
      'pkg-containers.githubusercontent.com',
      'quay.io',
      'cdn.quay.io',
      'mcr.microsoft.com',
    ]);
    expect(found.downloads).toEqual(['deb.nodesource.com']);
  });

  it('reads compose images and next/font only in a Next project', () => {
    expect(
      reading('docker-compose.prod.yml', 'services:\n  db:\n    image: "postgres:16"\n').hosts,
    ).toContain('registry-1.docker.io');
    const source = "import { Inter } from 'next/font/google';";
    expect(reading('layout.tsx', source).hosts).toEqual([]);
    expect(reading('layout.tsx', source, { usesNext: true }).hosts).toEqual([
      'fonts.googleapis.com',
      'fonts.gstatic.com',
    ]);
  });
});
