#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import dotenv from 'dotenv';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { FastmailClient } from './fastmail-client.js';
import { EmailAnalyticsEngine } from './email-analytics.js';
import { dispatchTool, listToolDescriptors } from './tools.js';
dotenv.config();
const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf-8'));
const email = process.env.FASTMAIL_EMAIL;
const apiToken = process.env.FASTMAIL_API_TOKEN;
if (!email || !apiToken) {
    console.error('Error: Missing required environment variables');
    console.error('Please set FASTMAIL_EMAIL and FASTMAIL_API_TOKEN in your .env file');
    console.error('See .env.example for details');
    process.exit(1);
}
const fastmail = new FastmailClient(email, apiToken);
const analytics = new EmailAnalyticsEngine(fastmail);
const server = new Server({
    name: 'fastmail-mcp',
    version: pkg.version
}, {
    capabilities: {
        tools: {},
        prompts: {}
    }
});
let initialized = false;
async function ensureInitialized() {
    if (!initialized) {
        try {
            await fastmail.initialize();
            initialized = true;
            console.error('Fastmail client initialized successfully');
        }
        catch (error) {
            console.error('Failed to initialize Fastmail client:', error);
            throw error;
        }
    }
}
server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: listToolDescriptors()
}));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
        await ensureInitialized();
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
            content: [{ type: 'text', text: `Error: ${message}` }],
            isError: true
        };
    }
    const result = await dispatchTool(name, args, { fastmail, analytics });
    return result;
});
server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: [
        {
            name: 'inbox_summary',
            description: 'Get a summary of unread emails in the inbox'
        },
        {
            name: 'compose_reply',
            description: 'Compose a reply to an email',
            arguments: [
                { name: 'emailId', description: 'ID of the email to reply to', required: true },
                { name: 'tone', description: 'Tone of the reply', required: true }
            ]
        }
    ]
}));
server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    switch (name) {
        case 'inbox_summary':
            return {
                messages: [{
                        role: 'user',
                        content: {
                            type: 'text',
                            text: 'Please give me a summary of my unread emails in the inbox. List the sender, subject, and a brief preview for each.'
                        }
                    }]
            };
        case 'compose_reply': {
            const emailId = typeof args.emailId === 'string' ? args.emailId : undefined;
            const tone = typeof args.tone === 'string' ? args.tone : undefined;
            if (!emailId || !tone) {
                throw new Error('compose_reply requires both `emailId` and `tone` arguments');
            }
            return {
                messages: [{
                        role: 'user',
                        content: {
                            type: 'text',
                            text: `Please help me compose a ${tone} reply to the email with ID ${emailId}. First, get the email details to understand the context, then draft an appropriate response.`
                        }
                    }]
            };
        }
        default:
            throw new Error(`Unknown prompt: ${name}`);
    }
});
function maskEmail(addr) {
    return addr.replace(/^(.).*?(@.*)$/, '$1***$2');
}
async function main() {
    console.error(`Starting Fastmail MCP Server v${pkg.version}...`);
    console.error('Email:', maskEmail(email));
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('Fastmail MCP Server running');
}
main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
});
