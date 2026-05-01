"""Minimal NVIDIA NIM streaming example using the OpenAI-compatible client.

Independent of chat.html / proxy.py — just a smoke test for your API key.
Run:
    export NVIDIA_API_KEY=nvapi-...
    python3 chat.py
"""
import os

from openai import OpenAI

client = OpenAI(
    base_url="https://integrate.api.nvidia.com/v1",
    api_key=os.environ["NVIDIA_API_KEY"],
)

completion = client.chat.completions.create(
    model="meta/llama-3.3-70b-instruct",
    messages=[{"role": "user", "content": "Explain quicksort in 2 lines."}],
    temperature=0.7,
    top_p=0.95,
    max_tokens=512,
    stream=True,
)

for chunk in completion:
    if not getattr(chunk, "choices", None):
        continue
    delta = chunk.choices[0].delta
    reasoning = getattr(delta, "reasoning", None) or getattr(delta, "reasoning_content", None)
    if reasoning:
        print(reasoning, end="", flush=True)
    if delta.content:
        print(delta.content, end="", flush=True)
print()
