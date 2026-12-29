# Connect Award Flight Planner

[← Overview](../README.md) · [Download the visual guide](https://github.com/vedadnya/pointme-mcp/releases/latest/download/Award-Flight-Planner.html) · [Run locally](technical.md)

Plan dates and airports or compare fares you supply. These tools work without a point.me account. They can’t check live availability or book flights.

## Choose your AI

**Claude Desktop** can use the installer directly. **Web apps** need an HTTPS URL ending in `/mcp`. Copy it from a trusted host’s setup page or [host your own connector](hosting.md).

| AI | Where to start | What to do |
| :--- | :--- | :--- |
| <img src="claude.svg" alt="" width="20"> **Claude Desktop** | Settings → Desktop app → Manage extensions | Under **Advanced settings → Install Extension**, select [pointme-mcp.mcpb](https://github.com/vedadnya/pointme-mcp/releases/latest/download/pointme-mcp.mcpb). The installer is unsigned. Review its permissions before installing. [Help](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) |
| <img src="claude.svg" alt="" width="20"> **Claude web** | [Connectors](https://claude.ai/customize/connectors) → + Add | Choose **Add custom connector**, paste the URL, select **No sign-in** and add it. [Help](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| <img src="chatgpt.svg" alt="" width="20"> **ChatGPT** | [Plugins](https://chatgpt.com/plugins) → + | Choose **Add custom MCP server**. Use the settings below, review the warning, then **Create as a plugin** and install it. [Help](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| <img src="grok.svg" alt="" width="20"> **Grok** | [Connectors](https://grok.com/connectors) → New Connector | Choose **Custom**, paste the URL and complete setup. [Help](https://docs.grok.com/grok/connectors) |
| <img src="perplexity.svg" alt="" width="20"> **Perplexity** | [Plugins](https://www.perplexity.ai/plugins) → Add custom | Choose **Add MCP connector → Remote**. Use the settings below. Select **Add as plugin** and **Connect** if prompted. [Help](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors) |
| <img src="gemini.svg" alt="" width="20"> **Gemini** | [Connected Apps](https://gemini.google.com/apps) → Custom apps | Select **Add a custom app**. Paste the URL, choose **Next** and follow the prompts. [Help](https://support.google.com/gemini/answer/17209137?hl=en) |

### Web connector settings

| Field | Enter or select |
| --- | --- |
| Name | Award Flight Planner |
| URL | The hosted **Connector URL** ending in `/mcp` |
| Authentication | **None** or **No sign-in** |
| Transport, if asked | **Streamable HTTP** |
| Network, if asked | **Public** |

Only share travel details with hosts you trust. Never enter your point.me password, browser token or cookies.

## Try it in a new chat

Select **Award Flight Planner** in your AI’s tools and ask for a comparison.

> Use Award Flight Planner to compare Example Air fares for one person. Flight A is 42,500 miles + $313.30 and Flight B is 44,000 miles + $13. Which costs less at 1.5¢ per mile?

Check that your AI called `compare_awards`. **Flight B saves $277.80** at $673.00 versus $950.80.

<details>
<summary>Try a flexible trip</summary>

> Use Award Flight Planner to list dates and airports for a one-way business-class trip from SFO to HND or NRT on October 15, 2027, plus or minus five days.

`plan_search` returns **22 combinations** across 11 dates and two airports.

</details>

## Trouble connecting?

- **ChatGPT** requires an eligible account and [permission to create a plugin](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).
- **Gemini** requires a US personal account in English, age 18 or older, with History on. [Check eligibility](https://support.google.com/gemini/answer/17209137?hl=en).
- **Managed accounts** may require an administrator to add a connector.
- **Connection failed?** Open the hosted setup page to wake the service and copy the URL again. GitHub links, local files and localhost addresses won’t work as web connector URLs.
