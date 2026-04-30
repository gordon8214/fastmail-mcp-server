import { z } from 'zod';
import { FastmailClient } from './fastmail-client.js';
import { EmailAnalyticsEngine } from './email-analytics.js';
export interface ToolContext {
    fastmail: FastmailClient;
    analytics: EmailAnalyticsEngine;
}
export interface ToolResultContent {
    type: 'text';
    text: string;
}
export interface ToolResult {
    content: ToolResultContent[];
    isError?: boolean;
}
export interface ToolDefinition {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    argsSchema: z.ZodTypeAny;
    handler: (args: any, ctx: ToolContext) => Promise<ToolResult>;
}
export declare const TOOLS: ToolDefinition[];
export declare function listToolDescriptors(): {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}[];
export declare function dispatchTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolResult>;
