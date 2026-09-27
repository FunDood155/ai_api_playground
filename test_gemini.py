from google import genai
from dotenv import load_dotenv
import os

load_dotenv()

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

chat = client.chats.create(model="gemini-3.6-flash")

response1 = chat.send_message("My name is Alex.")
print("AI:", response1.text)

response2 = chat.send_message("What is my name?")
print("AI:", response2.text)