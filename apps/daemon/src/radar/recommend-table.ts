import { ReleaseSource } from '@10db/contracts';

/** A well-known framework or tool: what it is called, the dependency names that mean it, and where its releases are. */
export interface RecommendEntry {
  readonly displayName: string;
  /** Dependency names that mean this entry, compared as written in a manifest (Python names ignore case). */
  readonly packages: readonly string[];
  readonly source: ReleaseSource;
  /** An npm package name, or a GitHub `owner/repo`. */
  readonly watch: string;
}

const npm = (displayName: string, watch: string, ...also: string[]): RecommendEntry => ({
  displayName,
  packages: [watch, ...also],
  source: ReleaseSource.Npm,
  watch,
});

const github = (
  displayName: string,
  repository: string,
  ...packages: string[]
): RecommendEntry => ({
  displayName,
  packages,
  source: ReleaseSource.Github,
  watch: repository,
});

// The order is the ranking among dependencies of the same kind. Only what is listed is ever recommended: there is no
// lookup of an unknown dependency.
export const RECOMMEND_TABLE: readonly RecommendEntry[] = [
  npm('Next.js', 'next'),
  npm('React', 'react', 'react-dom'),
  npm('Vue', 'vue'),
  npm('Svelte', 'svelte'),
  npm('Angular', '@angular/core'),
  npm('Vite', 'vite'),
  npm('TypeScript', 'typescript'),
  npm('Mantine', '@mantine/core'),
  npm('Tailwind CSS', 'tailwindcss'),
  npm('TanStack Router', '@tanstack/react-router'),
  npm('TanStack Query', '@tanstack/react-query'),
  npm('Drizzle ORM', 'drizzle-orm'),
  npm('Prisma', 'prisma', '@prisma/client'),
  npm('Hono', 'hono'),
  npm('Express', 'express'),
  npm('Fastify', 'fastify'),
  npm('zod', 'zod'),
  npm('Playwright', '@playwright/test', 'playwright'),
  npm('Vitest', 'vitest'),
  npm('Jest', 'jest'),
  npm('ESLint', 'eslint'),
  npm('Tauri', '@tauri-apps/api', '@tauri-apps/cli'),
  npm('Electron', 'electron'),
  npm('Astro', 'astro'),
  npm('Remix', '@remix-run/react'),
  npm('Expo', 'expo'),
  github('Django', 'django/django', 'django'),
  github('FastAPI', 'fastapi/fastapi', 'fastapi'),
  github('Flask', 'pallets/flask', 'flask'),
  github('Pydantic', 'pydantic/pydantic', 'pydantic'),
  github('SQLAlchemy', 'sqlalchemy/sqlalchemy', 'sqlalchemy'),
  github('Celery', 'celery/celery', 'celery'),
  github('pytest', 'pytest-dev/pytest', 'pytest'),
  github('Alembic', 'sqlalchemy/alembic', 'alembic'),
  github('Django REST framework', 'encode/django-rest-framework', 'djangorestframework'),
  github('Starlette', 'encode/starlette', 'starlette'),
  github('Uvicorn', 'encode/uvicorn', 'uvicorn'),
  github('Ruff', 'astral-sh/ruff', 'ruff'),
];
