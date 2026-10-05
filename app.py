import os

from flask import Flask, render_template, request
from dotenv import load_dotenv
from google import genai
from google.genai import errors
from supabase import create_client

app = Flask(__name__)

load_dotenv()

# Supabase
supabase_url = os.getenv("SUPABASE_URL")
supabase_key = os.getenv("SUPABASE_KEY")

supabase = create_client(supabase_url, supabase_key)

# Gemini
api_key = os.getenv("GEMINI_API_KEY")

client = genai.Client(api_key=api_key)
chat = client.chats.create(model="gemini-3.6-flash")

# Stores the current conversation ID
conversation_id = None

# Stores messages for displaying them in the UI
conversation = []


@app.route("/", methods=["GET", "POST"])
def home():

    global conversation_id

    if request.method == "POST":

        # Get the user's prompt
        prompt = request.form["prompt"].strip()

        if not prompt:
            return render_template(
                "index.html",
                error="Please enter a prompt."
            )

        # Create a conversation if this is the first message
        if conversation_id is None:

            result = supabase.table("conversations").insert({
                "title": "New Conversation"
            }).execute()

            conversation_id = result.data[0]["id"]

        # Save user's message to database
        supabase.table("messages").insert({
            "conversation_id": conversation_id,
            "role": "user",
            "content": prompt
        }).execute()

        try:

            # Send prompt to Gemini
            response = chat.send_message(prompt)

            supabase.table("messages").insert({
                "conversation_id": conversation_id,
                "role": "ai",
                "content": response.text
            }).execute()

            # Add user message to UI conversation
            conversation.append({
                "role": "user",
                "content": prompt
            })

            # Add AI response to UI conversation
            conversation.append({
                "role": "ai",
                "content": response.text
            })

            return render_template(
                "index.html",
                conversation=conversation
            )

        except errors.APIError as e:

            print("Gemini API Error:", e)

            return render_template(
                "index.html",
                prompt=prompt,
                error="The AI service is temporarily busy. Please try again."
            )

    if conversation_id is not None:
        messages = (
            supabase
            .table("messages")
            .select("*")
            .eq("conversation_id", conversation_id)
            .order("created_at")
            .execute()
        )

        conversation = messages.data

        return render_template(
            "index.html",
            conversation=conversation
        )

    return render_template("index.html")


if __name__ == "__main__":
    app.run(debug=True)