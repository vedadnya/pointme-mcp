![Award Flight Planner — compare fares and plan flexible dates with your AI](docs/banner.svg)

# Connect Award Flight Planner

Compare the miles and cash for flights you’ve found, or ask for a list of dates and airports to check. These two tools work without a point.me account. **They don’t search live seats or book flights.**

[Download the standalone visual guide](dist/Award-Flight-Planner.html) · [Get the Claude Desktop installer](dist/pointme-mcp.mcpb) · [Host a connector](docs/hosting.md)

If you downloaded the ZIP, extract it first and double-click **CONNECT.html**. To share just one file, send **Award-Flight-Planner.html** from the dist folder. It contains the desktop installer.

## Choose your AI

**Claude Desktop** can install the included file directly. **For web apps**, copy the HTTPS address ending in `/mcp` from whoever hosts the planner. If you’re the first person setting it up, [create that address once](docs/hosting.md). Everyone else can use the same address.

| AI | Where to start | What to do |
| :--- | :--- | :--- |
| <img src="docs/claude.svg" alt="" width="23" align="absmiddle"> **Claude Desktop** | Settings → Desktop app → Manage extensions | In **Advanced settings**, choose **Install Extension** and select [pointme-mcp.mcpb](dist/pointme-mcp.mcpb). [Help](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) |
| <img src="docs/claude.svg" alt="" width="23" align="absmiddle"> **Claude web** | [Connectors](https://claude.ai/customize/connectors) → + Add | Choose **Add custom connector**, paste the URL, select **No sign-in** and add it. [Help](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| <img src="docs/chatgpt.svg" alt="" width="23" align="absmiddle"> **ChatGPT** | [Plugins](https://chatgpt.com/plugins) → + | Choose **Add custom MCP server**, fill in the connection details below, review the warning, then **Create as a plugin** and install it. [Help](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| <img src="docs/grok.svg" alt="" width="23" align="absmiddle"> **Grok** | [Connectors](https://grok.com/connectors) → New Connector | Choose **Custom**, paste the URL and complete setup. [Help](https://docs.grok.com/grok/connectors) |
| <img src="docs/perplexity.svg" alt="" width="23" align="absmiddle"> **Perplexity** | [Plugins](https://www.perplexity.ai/plugins) → Add custom | Choose **Add MCP connector → Remote**. Use the settings below. Select **Add as plugin** and **Connect** if prompted. [Help](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors) |
| <img src="docs/gemini.svg" alt="" width="23" align="absmiddle"> **Gemini** | [Connected Apps](https://gemini.google.com/apps) → Custom apps | On the web, select **Add a custom app**. Paste the URL, choose **Next** and follow the prompts. [Help](https://support.google.com/gemini/answer/17209137?hl=en) |

### What goes in the setup form?

| Field | Enter or select |
| --- | --- |
| Name | **Award Flight Planner** |
| URL | Copy the **Connector URL** from the hosted guide. It ends in `/mcp`. |
| Authentication | **None** or **No sign-in** for this shared version |
| Transport, if asked | **Streamable HTTP** |
| Network, if asked | **Public** |

Only connect a server you trust with the travel details you share. Never enter your point.me password, browser token or cookies.

## Try it in a new chat

Select **Award Flight Planner** from your AI’s tools. Send this prompt.

> Use Award Flight Planner to compare Example Air fares for one person. Flight A is 42,500 miles + $313.30 and Flight B is 44,000 miles + $13. Which costs less at 1.5¢ per mile?

| Flight | Miles valued at 1.5¢ | Cash | Estimated total |
| :--- | ---: | ---: | ---: |
| A | $637.50 | $313.30 | $950.80 |
| **B** | **$660.00** | **$13.00** | **$673.00** |

**Flight B saves $277.80.** Check that your AI called `compare_awards`. The correct number alone can come from mental arithmetic.

<details>
<summary><strong>Try a flexible trip instead</strong></summary>

> Use Award Flight Planner to list dates and airports for a one-way business-class trip from SFO to HND or NRT on October 15, 2027, plus or minus five days.

The `plan_search` tool returns **22 combinations** across 11 dates and two airports. Each one is a search to try, with no seat availability implied.

</details>

<details>
<summary><strong>I don’t see the option to add a connector</strong></summary>

- **ChatGPT** requires an eligible account and permission to create a custom MCP plugin. Check [workspace permissions](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).
- **Gemini** currently requires an English-language personal account in the US, age 18 or older, with History on. [Check eligibility](https://support.google.com/gemini/answer/17209137?hl=en).
- **Managed accounts** may require an administrator to add the connector. The desktop installer is unsigned. Review the source and permissions before installation.
- **Connection failed?** Open the hosted guide to wake the service. Copy the full URL again, including `/mcp`. A local file, a Git link and a localhost address cannot serve as the remote URL.

</details>

<details>
<summary><strong>I want to run it locally or connect a different AI</strong></summary>

The [developer guide](docs/technical.md) covers standard MCP over stdio, authenticated loopback HTTP, JSON commands, and the separate experimental live adapter. Only the source installation includes that adapter. Its direct live access is unverified and requires compatible point.me authorization.

</details>

---

Independent community project, unaffiliated with point.me or the AI providers. [LobeHub brand icons](docs/ICON-LICENSE.txt) · [Phosphor icons](extension/ICON-LICENSE.txt)
