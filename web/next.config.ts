import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
export default function config(phase:string):NextConfig { return {
  output: phase===PHASE_DEVELOPMENT_SERVER ? undefined : 'export',
  distDir: phase===PHASE_DEVELOPMENT_SERVER ? '.next-dev' : 'web-export',
  turbopack: { root: process.env.CLOUDVAULT_SOURCE_ROOT ?? process.cwd() },
  images: { unoptimized: true },
  devIndicators: false,
}; }
