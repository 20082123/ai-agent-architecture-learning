#!/usr/bin/env python3
# Harness: Budget Control -- Four-dimensional safety net
"""
h02_budget_control.py - Budget Tracker Pattern

The four-dimensional safety net every production agent needs:

    +-------------------+
    |  BudgetTracker    |
    +-------------------+
    |  max_turns = 25  |  <-- Prevent infinite loops
    |  max_cost  = 5.0 |  <-- Protect your wallet
    |  max_time  = 300 |  <-- Prevent hanging
    +-------------------+
             |
             v
    check() before each turn --> over limit? graceful summary

Key insight: Don't crash when budget runs out. Let the model summarize what it found.
"""

import os
import subprocess
import time

try:
    import readline
except ImportError:
    pass

from anthropic import Anthropic
from dotenv import load_dotenv

load_dotenv(override=True)

if os.getenv("ANTHROPIC_BASE_URL"):
    os.environ.pop("ANTHROPIC_AUTH_TOKEN", None)


# -- Tools --

def run_bash(command: str) -> str:
    dangerous = ["rm -rf /", "sudo", "shutdown", "reboot"]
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


TOOLS = [{
    "name": "bash",
    "description": "Run a shell command.",
    "input_schema": {
        "type": "object",
        "properties": {"command": {"type": "string"}},
        "required": ["command"],
    },
}]

TOOL_HANDLERS = {"bash": run_bash}


# -- Budget Tracker: The core pattern --

class BudgetTracker:
    def __init__(self, max_turns=25, max_cost=5.0, max_seconds=300, max_tokens=200000):
        self.max_turns = max_turns
        self.max_cost = max_cost
        self.max_seconds = max_seconds
        self.max_tokens = max_tokens

        self.turns = 0
        self.total_cost = 0.0
        self.total_input_tokens = 0
        self.total_output_tokens = 0
        self.start_time = time.time()

    def check(self) -> dict:
        """Check if we're within budget. Returns {ok, reason, current, limit}"""
        if self.turns >= self.max_turns:
            return {
                "ok": False,
                "reason": "turns",
                "current": self.turns,
                "limit": self.max_turns,
            }

        elapsed = time.time() - self.start_time
        if elapsed >= self.max_seconds:
            return {
                "ok": False,
                "reason": "time",
                "current": round(elapsed),
                "limit": self.max_seconds,
            }

        if self.total_cost >= self.max_cost:
            return {
                "ok": False,
                "reason": "cost",
                "current": round(self.total_cost, 4),
                "limit": self.max_cost,
            }

        total_tokens = self.total_input_tokens + self.total_output_tokens
        if total_tokens >= self.max_tokens:
            return {
                "ok": False,
                "reason": "tokens",
                "current": total_tokens,
                "limit": self.max_tokens,
            }

        return {"ok": True}

    def record_turn(self, input_tokens: int, output_tokens: int):
        """Record token usage for this turn and estimate cost"""
        self.turns += 1
        self.total_input_tokens += input_tokens
        self.total_output_tokens += output_tokens

        # Claude 3.5 Sonnet pricing
        cost = (input_tokens * 3.0 + output_tokens * 15.0) / 1_000_000
        self.total_cost += cost

    def get_remaining_percent(self) -> float:
        """Get remaining budget percentage (0-100)"""
        turns_pct = 100 - (self.turns / self.max_turns) * 100
        cost_pct = 100 - (self.total_cost / self.max_cost) * 100
        elapsed = time.time() - self.start_time
        time_pct = 100 - (elapsed / self.max_seconds) * 100
        return min(turns_pct, cost_pct, time_pct)

    def get_summary_text(self) -> str:
        """Human-readable budget status"""
        elapsed = round(time.time() - self.start_time)
        total_tokens = self.total_input_tokens + self.total_output_tokens
        return (
            f"Turns: {self.turns}/{self.max_turns} | "
            f"Tokens: {total_tokens}/{self.max_tokens} | "
            f"Cost: ${self.total_cost:.4f}/${self.max_cost} | "
            f"Time: {elapsed}s/{self.max_seconds}s"
        )


# -- QueryEngine with Budget integrated --

class QueryEngine:
    def __init__(self, config: dict):
        self.config = config
        self.messages = []
        self.client = Anthropic(
            api_key=config["api_key"],
            base_url=config.get("base_url"),
        )
        self.budget = BudgetTracker(
            max_turns=config.get("max_turns", 25),
            max_cost=config.get("max_cost", 5.0),
            max_seconds=config.get("max_seconds", 300),
        )

    def query(self, user_input: str) -> str:
        self.messages.append({"role": "user", "content": user_input})
        print(f"\n📊 Initial budget: {self.budget.get_summary_text()}")

        while True:
            budget_check = self.budget.check()
            if not budget_check["ok"]:
                print(f"\n⚠️  Budget limit reached: {budget_check['reason']}")
                print(f"   Asking model to summarize gracefully...")

                # Budget exhausted. Ask the model to summarize what it found.
                # This is the key: Don't just crash. Get value for your money.
                self.messages.append({
                    "role": "user",
                    "content": (
                        f"Budget limit reached: {budget_check['reason']} "
                        f"({budget_check['current']}/{budget_check['limit']}). "
                        "Please SUMMARIZE what you have found so far "
                        "and give a final answer to my original question. "
                        "Do NOT ask for more tools or try to continue. "
                        "This is your final chance to respond."
                    ),
                })

                response = self.client.messages.create(
                    model=self.config["model"],
                    system=self.config["system_prompt"],
                    messages=self.messages,
                    tools=TOOLS,
                    max_tokens=4000,
                )

                final_text = self._get_final_text(response)
                print("\n" + final_text)
                return final_text

            # Warning at 20% remaining
            remaining = self.budget.get_remaining_percent()
            if remaining < 20:
                print(f"\n⚠️  Warning: ~{round(remaining)}% budget remaining")

            # Normal execution
            response = self.client.messages.create(
                model=self.config["model"],
                system=self.config["system_prompt"],
                messages=self.messages,
                tools=TOOLS,
                max_tokens=8000,
            )

            self.messages.append({"role": "assistant", "content": response.content})
            self.budget.record_turn(
                input_tokens=response.usage.input_tokens,
                output_tokens=response.usage.output_tokens,
            )

            for block in response.content:
                if block.type == "text":
                    print(block.text, end="", flush=True)

            if response.stop_reason != "tool_use":
                print("\n✅ Query complete")
                return self._get_final_text(response)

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

            self.messages.append({"role": "user", "content": results})
            print(f"📊 {self.budget.get_summary_text()}")

    def _get_final_text(self, response) -> str:
        return "".join(b.text for b in response.content if hasattr(b, "text"))


# -- Demo --

def main():
    config = {
        "api_key": os.environ["ANTHROPIC_API_KEY"],
        "base_url": os.getenv("ANTHROPIC_BASE_URL"),
        "model": os.environ.get("MODEL_ID", "claude-3-5-sonnet-20241022"),
        "system_prompt": "You are a coding assistant. Use bash to solve tasks.",
        "max_turns": 5,  # Small limit for demo
        "max_cost": 0.10,
        "max_seconds": 120,
    }

    engine = QueryEngine(config)
    print("=" * 60)
    print("h02: Budget Control Pattern Demo")
    print("=" * 60)
    print(f"Budget limits: {config['max_turns']} turns, ${config['max_cost']}, {config['max_seconds']}s")
    print("\nTry this prompt (it will hit the turn limit):")
    print("  List all files, then for each file, describe what it does")
    print("\nType 'quit' to exit.\n")

    while True:
        try:
            user_input = input("You: ").strip()
            if not user_input:
                continue
            if user_input.lower() in ("quit", "exit"):
                break

            print("\nAssistant: ", end="", flush=True)
            engine.query(user_input)
            print()

        except KeyboardInterrupt:
            print("\nAborted.\n")
        except Exception as e:
            print(f"\n❌ Error: {e}\n")


if __name__ == "__main__":
    main()
