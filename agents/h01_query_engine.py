#!/usr/bin/env python3
# Harness: Query Engine -- State encapsulation pattern
"""
h01_query_engine.py - The Query Engine Pattern

The entire secret of maintainable agent architecture in one class:

    class QueryEngine:
        def __init__(self, config):
            self.messages = []
            self.config = config

        def query(self, user_input):
            while not self.aborted:
                response = call_llm(messages, tools)
                execute tools
                append results

All state is encapsulated. Each instance = one session.
Lifecycle methods (abort, get_stats) are natural.
Testing is trivial via dependency injection.
"""

import os
import subprocess
import time

try:
    import readline
    readline.parse_and_bind('set bind-tty-special-chars off')
    readline.parse_and_bind('set input-meta on')
    readline.parse_and_bind('set output-meta on')
    readline.parse_and_bind('set convert-meta off')
except ImportError:
    pass

from anthropic import Anthropic
from dotenv import load_dotenv

load_dotenv(override=True)

if os.getenv("ANTHROPIC_BASE_URL"):
    os.environ.pop("ANTHROPIC_AUTH_TOKEN", None)


# -- Tool definitions --

def run_bash(command: str) -> str:
    dangerous = ["rm -rf /", "sudo", "shutdown", "reboot", "> /dev/"]
    if any(d in command for d in dangerous):
        return "Error: Dangerous command blocked"
    try:
        r = subprocess.run(command, shell=True, cwd=os.getcwd(),
                          capture_output=True, text=True, timeout=120)
        out = (r.stdout + r.stderr).strip()
        return out[:50000] if out else "(no output)"
    except subprocess.TimeoutExpired:
        return "Error: Timeout (120s)"
    except (FileNotFoundError, OSError) as e:
        return f"Error: {e}"


def read_file(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read()
    except Exception as e:
        return f"Error reading {path}: {e}"


TOOLS = [
    {
        "name": "bash",
        "description": "Run a shell command.",
        "input_schema": {
            "type": "object",
            "properties": {"command": {"type": "string"}},
            "required": ["command"],
        },
    },
    {
        "name": "read_file",
        "description": "Read a file from disk.",
        "input_schema": {
            "type": "object",
            "properties": {"path": {"type": "string"}},
            "required": ["path"],
        },
    },
]

TOOL_HANDLERS = {
    "bash": run_bash,
    "read_file": read_file,
}


# -- The core pattern: QueryEngine class --

class QueryEngine:
    def __init__(self, config: dict):
        self.config = config
        self.messages = []
        self.aborted = False
        self.budget_used = 0
        self.session_id = f"session_{int(time.time())}"
        self.client = Anthropic(
            api_key=config["api_key"],
            base_url=config.get("base_url"),
        )

    def query(self, user_input: str) -> str:
        """Execute a query with full state encapsulation."""
        self.messages.append({"role": "user", "content": user_input})
        print(f"\n🤖 Query started (session: {self.session_id})")
        print(f"📨 Message count: {len(self.messages)}")

        while not self.aborted:
            response = self.client.messages.create(
                model=self.config["model"],
                system=self.config["system_prompt"],
                messages=self.messages,
                tools=TOOLS,
                max_tokens=8000,
            )

            self.messages.append({"role": "assistant", "content": response.content})

            # Print assistant's text
            for block in response.content:
                if block.type == "text":
                    print(block.text, end="", flush=True)

            if response.stop_reason != "tool_use":
                print("\n✅ Query complete")
                return self._get_final_text(response)

            # Execute tools
            print("\n\n🔧 Executing tools...")
            results = []
            for block in response.content:
                if block.type == "tool_use":
                    handler = TOOL_HANDLERS.get(block.name)
                    if handler:
                        print(f"   → {block.name}: {str(block.input)[:80]}...")
                        output = handler(**block.input)
                        results.append({
                            "type": "tool_result",
                            "tool_use_id": block.id,
                            "content": str(output)[:50000],
                        })
                    else:
                        results.append({
                            "type": "tool_result",
                            "tool_use_id": block.id,
                            "content": f"Unknown tool: {block.name}",
                        })

            self.messages.append({"role": "user", "content": results})
            print(f"📨 Message count now: {len(self.messages)}\n")

        return "\n[Query aborted by user]"

    def abort(self):
        """Abort the currently running query"""
        self.aborted = True
        print("\n⚠️  Query aborted")

    def get_stats(self) -> dict:
        """Get current session statistics"""
        return {
            "message_count": len(self.messages),
            "budget_used": self.budget_used,
            "aborted": self.aborted,
            "session_id": self.session_id,
        }

    def _get_final_text(self, response) -> str:
        return "".join(
            b.text for b in response.content if hasattr(b, "text")
        ) or "(no response)"


# -- Demo --

def main():
    config = {
        "api_key": os.environ["ANTHROPIC_API_KEY"],
        "base_url": os.getenv("ANTHROPIC_BASE_URL"),
        "model": os.environ.get("MODEL_ID", "claude-3-5-sonnet-20241022"),
        "system_prompt": (
            f"You are a coding assistant at {os.getcwd()}. "
            "Use bash and read_file to explore and solve tasks. "
            "Be concise and direct."
        ),
    }

    engine = QueryEngine(config)
    print("=" * 60)
    print("h01: Query Engine Pattern Demo")
    print("=" * 60)
    print(f"Working directory: {os.getcwd()}")
    print(f"Model: {config['model']}")
    print("\nTry these prompts:")
    print("  1. Read README.md in the learn-claude-code directory")
    print("  2. Count Python files in the agents folder")
    print("  3. Press Ctrl+C to test abort functionality")
    print("\nType 'quit' to exit.")
    print("-" * 60 + "\n")

    while True:
        try:
            user_input = input("You: ").strip()
            if not user_input:
                continue
            if user_input.lower() in ("quit", "exit"):
                break

            print("\nAssistant: ", end="", flush=True)
            result = engine.query(user_input)

            print("\n" + "-" * 60)
            print("📊 Stats:", engine.get_stats())
            print("-" * 60 + "\n")

        except KeyboardInterrupt:
            engine.abort()
            print("\nAborted. Continue or type 'quit' to exit.\n")
        except Exception as e:
            print(f"\n❌ Error: {e}\n")


if __name__ == "__main__":
    main()
