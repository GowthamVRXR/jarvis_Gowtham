/**
 * Local Whisper Service Manager
 * 
 * Manages the lifecycle of a local whisper.cpp server process.
 * Handles auto-download of models and transparent process management.
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, createWriteStream, chmodSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";
import { pipeline } from "node:stream/promises";

export interface WhisperConfig {
  binPath: string;    // Path to server.exe
  modelPath: string;  // Path to ggml-base.en.bin
  port: number;
}

export class LocalWhisperService {
  private process: ChildProcess | null = null;
  private config: WhisperConfig;
  private dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    
    // Default paths inside the JARVIS data directory
    const whisperDir = join(this.dataDir, 'whisper');
    this.config = {
      binPath: join(whisperDir, 'server.exe'),
      modelPath: join(whisperDir, 'ggml-base.en.bin'),
      port: 8080
    };
  }

  public isInstalled(): boolean {
    return existsSync(this.config.binPath) && existsSync(this.config.modelPath);
  }

  public isRunning(): boolean {
    return this.process !== null && !this.process.killed;
  }

  public async start(): Promise<boolean> {
    if (this.isRunning()) return true;
    if (!this.isInstalled()) {
      console.log("[Whisper] Local whisper server not found. Please install via Dashboard.");
      return false;
    }

    try {
      console.log(`[Whisper] Starting local whisper server on port ${this.config.port}...`);
      
      this.process = spawn(this.config.binPath, [
        "-m", this.config.modelPath,
        "--port", String(this.config.port),
        "--host", "127.0.0.1"
      ], {
        detached: false,
        stdio: 'ignore' // We don't want to flood the logs
      });

      this.process.on('error', (err) => {
        console.error(`[Whisper] Server process error: ${err}`);
        this.process = null;
      });

      this.process.on('exit', (code) => {
        if (code !== 0 && !shutdownInProgress) {
          console.error(`[Whisper] Server process exited with code ${code}`);
        }
        this.process = null;
      });

      // Give it a second to bind to the port
      await new Promise(resolve => setTimeout(resolve, 1500));
      return true;
    } catch (err) {
      console.error(`[Whisper] Failed to start server: ${err}`);
      return false;
    }
  }

  public async stop(): Promise<void> {
    if (this.process) {
      console.log("[Whisper] Stopping local whisper server...");
      this.process.kill();
      this.process = null;
    }
  }

  public async downloadAssets(onProgress?: (msg: string) => void): Promise<boolean> {
    const whisperDir = join(this.dataDir, 'whisper');
    if (!existsSync(whisperDir)) mkdirSync(whisperDir, { recursive: true });

    try {
      if (!existsSync(this.config.binPath)) {
        onProgress?.("Downloading whisper-server binary...");
        const binUrl = "https://github.com/ggerganov/whisper.cpp/releases/download/v1.7.1/whisper-v1.7.1-bin-win-msvc-x64.zip";
        const response = await fetch(binUrl);
        if (!response.ok) throw new Error(`Download failed: ${response.statusText}`);
        
        const zipPath = join(whisperDir, 'whisper.zip');
        await pipeline(response.body as any, createWriteStream(zipPath));
        
        onProgress?.("Extracting binary...");
        // Use PowerShell for extraction on Windows
        const psCmd = `Expand-Archive -Path "${zipPath}" -DestinationPath "${whisperDir}" -Force`;
        spawnSync("powershell", ["-Command", psCmd]);
        
        onProgress?.("Cleaning up zip...");
        const { unlinkSync } = await import("node:fs");
        unlinkSync(zipPath);
      }

      if (!existsSync(this.config.modelPath)) {
        onProgress?.("Downloading base model (quantized)...");
        const modelUrl = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin";
        const response = await fetch(modelUrl);
        if (!response.ok) throw new Error(`Model download failed: ${response.statusText}`);
        await pipeline(response.body as any, createWriteStream(this.config.modelPath));
      }

      onProgress?.("Local Whisper assets ready.");
      return true;
    } catch (err) {
      onProgress?.(`Error: ${err}`);
      console.error(`[Whisper] Asset download failed: ${err}`);
      return false;
    }
  }

  /**
   * Returns a status object for the UI
   */
  public getStatus() {
    return {
      installed: this.isInstalled(),
      running: this.isRunning(),
      port: this.config.port,
      model: path.basename(this.config.modelPath)
    };
  }
}

// Global state for exit handling
let shutdownInProgress = false;
export function setWhisperShutdown(val: boolean) { shutdownInProgress = val; }

// Import path at bottom to avoid circular deps if any in the future
import path from "node:path";
