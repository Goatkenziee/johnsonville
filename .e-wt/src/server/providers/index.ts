/**
 * Importing this module registers every provider adapter (side-effect imports).
 * Each provider folder is owned by one subsystem and calls registerProvider().
 */
import "./mock";
import "./fal";
import "./higgsfield";
import "./replicate";
import "./google";
import "./openai";
import "./runway";
import "./luma";
import "./kling";
import "./minimax";
import "./elevenlabs";
import "./comfyui";
import "./mcp";

export * from "./registry";
export * from "./types";
