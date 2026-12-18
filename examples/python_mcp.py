from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations

mcp = FastMCP("STYX Python Example")

@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
def add(a: int, b: int) -> int:
    """Add two integers."""
    return a + b

@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
def system_status() -> str:
    """Report example process readiness."""
    return "Online"

if __name__ == "__main__":
    mcp.run(transport="stdio")
