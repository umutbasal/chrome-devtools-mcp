/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {execSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type {Channel} from './browser.js';
import {logger} from './logger.js';

export async function forkProfile(channel: Channel): Promise<{
  userDataDir: string;
  cleanup: () => Promise<void>;
}> {
  if (os.platform() !== 'darwin') {
    throw new Error(
      '--dangerously-fork-default-profile is currently only supported on macOS.',
    );
  }

  const sourceRoot = getMacOSSourceRoot(channel);
  if (!fs.existsSync(sourceRoot)) {
    throw new Error(`Source profile directory not found: ${sourceRoot}`);
  }

  const tempDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'chrome-profile-fork-'),
  );
  logger(`Forking profile from ${sourceRoot} to ${tempDir}`);

  try {
    // We copy the Default profile and Local State (essential for Chrome)
    // while excluding large, unnecessary files.
    const exclusions = [
      'Default/GPUCache',
      'Default/Favicons',
      'Default/History',
      'Default/Shared Dictionary',
    ];
    const excludeArgs = exclusions.map(e => `--exclude "${e}"`).join(' ');

    // Use rsync to support exclusions.
    // We copy the "Default" directory and "Local State" file.
    // If we only copied Default, we'd still need Local State for Chrome to behave correctly.
    // We'll use a specific rsync command to pull only what we want.
    execSync(
      `rsync -a ${excludeArgs} --include "/Default/" --include "/Default/**" --include "/Local State" --exclude "*" "${sourceRoot}/" "${tempDir}/"`,
    );
  } catch (error) {
    fs.rmSync(tempDir, {recursive: true, force: true});
    throw new Error(`Failed to copy profile using rsync: ${error}`);
  }

  // Remove known runtime artifacts
  const artifacts = [
    'SingletonLock',
    'SingletonSocket',
    'SingletonCookie',
    'DevToolsActivePort',
  ];

  for (const artifact of artifacts) {
    const artifactPath = path.join(tempDir, artifact);
    if (fs.existsSync(artifactPath)) {
      try {
        fs.rmSync(artifactPath, {force: true});
      } catch (error) {
        logger(`Failed to remove artifact ${artifact}: ${error}`);
      }
    }
  }

  const cleanup = async () => {
    logger(`Cleaning up forked profile: ${tempDir}`);
    try {
      fs.rmSync(tempDir, {recursive: true, force: true});
    } catch (error) {
      // Best-effort cleanup
      logger(`Failed to cleanup temp directory ${tempDir}: ${error}`);
    }
  };

  // Register cleanup on process exit and termination signals
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const exitHandler = () => {
    // Synchronous cleanup for process exit
    try {
      fs.rmSync(tempDir, {recursive: true, force: true});
    } catch {
      // ignore
    }
  };

  process.on('exit', exitHandler);
  for (const signal of signals) {
    process.on(signal, () => {
      exitHandler();
      process.exit();
    });
  }

  return {
    userDataDir: tempDir,
    cleanup,
  };
}

function getMacOSSourceRoot(channel: Channel): string {
  const home = os.homedir();
  const base = path.join(home, 'Library/Application Support/Google');

  switch (channel) {
    case 'stable':
      return path.join(base, 'Chrome');
    case 'beta':
      return path.join(base, 'Chrome Beta');
    case 'dev':
      return path.join(base, 'Chrome Dev');
    case 'canary':
      return path.join(base, 'Chrome Canary');
    default:
      throw new Error(`Unsupported channel: ${channel}`);
  }
}
