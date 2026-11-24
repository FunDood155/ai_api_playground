"""Live Gemini diagnostic. Run explicitly with a development provider key."""

from google import genai
from dotenv import load_dotenv
import os
from pathlib import Path

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

chat = client.chats.create(model="gemini-3.6-flash")
# chat = client.chats.create(model="gemini-3.8-flash")

try:
    response1 = chat.send_message("define recursion in one line with eg")
    print()
    print("AI:", response1.text)
    print()
except:
    print("Not avilable")

# response2 = chat.send_message("What is my name?")
# print("AI:", response2.text)
