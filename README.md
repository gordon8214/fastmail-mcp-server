
🚀 Install as a Claude Code plugin
----------------------------------

This repo doubles as a single-plugin marketplace for [Claude Code](https://claude.com/claude-code). One command to add the marketplace, one to install:

```bash
/plugin marketplace add alexdiazdecerio/fastmail-mcp-server
/plugin install fastmail-mcp@fastmail-mcp-server
```

When the plugin is enabled, Claude Code prompts you for your Fastmail email and an [API token](https://www.fastmail.com/settings/security/tokens) (Mail + Submission scopes; **not** an app password). Values are stored in your Claude Code plugin config — treat that directory as secret-bearing.

To install from a local checkout while developing the plugin itself:

```bash
claude --plugin-dir /path/to/fastmail-mcp-server
```

If your Claude Code build doesn't surface the install-time prompts, the standalone server in the Development section below is a working alternative — run it directly with `FASTMAIL_EMAIL` and `FASTMAIL_API_TOKEN` in a `.env` file.

🖥️ Install as a Claude desktop extension
----------------------------------------

For the [Claude desktop app](https://claude.ai/download) (macOS/Windows), this repo also ships as an MCP Bundle (`.mcpb`) — a one-click installable extension.

1.   Download the latest `fastmail-mcp-<version>.mcpb` asset from the [latest release](https://github.com/alexdiazdecerio/fastmail-mcp-server/releases/latest).
2.   Open it (double-click on macOS, or drag into the Claude desktop app).
3.   Enter your Fastmail email and [API token](https://www.fastmail.com/settings/security/tokens) (Mail + Submission scopes; **not** an app password) when prompted. The token field is masked.

The bundle includes a portable `node_modules/`, so no `npm install` is required on the user's machine.

**Maintainers**: `npm run pack:mcpb` produces the `.mcpb` artifact. See [CLAUDE.md](CLAUDE.md) for the full release flow.

🧪 Development
--------------

### Available Scripts

```bash
npm run build      # Compile TypeScript
npm run watch      # Watch mode for development 
npm run dev        # Build and run server
npm run inspector  # Debug with MCP inspector
```

### Testing

```bash
npm test           # Stub — no real test suite yet
npm audit          # Security vulnerability scan
```

There is no real test suite. `test-analytics.js` at the repo root is an ad-hoc script, not wired into `npm test`.

🛡️ Security
------------

*   **Token-based Authentication** - No password storage
*   **Granular Permissions** - Minimum required access scope
*   **Environment Variables** - Secure credential management
*   **Audit Logging** - Track all API interactions

🤝 Contributing
---------------

Contributions are welcome. The project does not yet have a `CONTRIBUTING.md` — open an issue or PR and we'll iterate from there.

### Development Workflow

1.   Fork the repository
2.   Create a feature branch (`git checkout -b feature/amazing-feature`)
3.   Commit your changes (`git commit -m 'Add amazing feature'`)
4.   Push to the branch (`git push origin feature/amazing-feature`)
5.   Open a Pull Request

📈 Roadmap
----------

*   **Email Templates** - Reusable email templates
*   **Advanced Analytics** - Email usage insights and reports ✅ **COMPLETED v1.1.0**
*   **Multi-Account Support** - Manage multiple Fastmail accounts
*   **Webhook Support** - Real-time email notifications
*   **Plugin System** - Extensible architecture for custom features
*   **Threading Reliability** - Fix intermittent reply functionality issues

📞 Support
----------

*   **Documentation** - Comprehensive guides and API reference
*   **Issues** - Report bugs or request features on GitHub
*   **Discussions** - Community support and feature discussions

📄 License
----------

This project is licensed under the MIT License - see the [LICENSE](https://github.com/alexdiazdecerio/fastmail-mcp-server/blob/main/LICENSE) file for details.

🙏 Acknowledgments
------------------

*   **Fastmail** - For their excellent JMAP API
*   **Anthropic** - For the MCP protocol and Claude integration
*   **Community** - For feedback, contributions, and support

---

⭐ If this project helped you, please give it a star on GitHub! ⭐

[⚡ Get Started](mailto:hello@fastmail.com) • [📚 Documentation](https://github.com/alexdiazdecerio/fastmail-mcp-server/blob/main/docs) • [🐛 Report Bug](https://github.com/alexdiazdecerio/fastmail-mcp-server/issues) • [💡 Request Feature](https://github.com/alexdiazdecerio/fastmail-mcp-server/discussions)