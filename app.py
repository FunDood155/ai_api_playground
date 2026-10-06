import os

from flask import Flask, render_template, request, session, redirect
from dotenv import load_dotenv
from google import genai
from google.genai import errors
from supabase import create_client


app = Flask(__name__)
app.secret_key = "your-secret-key"

load_dotenv()


# -------------------------
# Supabase
# -------------------------

supabase_url = os.getenv("SUPABASE_URL")
supabase_key = os.getenv("SUPABASE_KEY")

supabase = create_client(supabase_url, supabase_key)


# -------------------------
# Gemini
# -------------------------

api_key = os.getenv("GEMINI_API_KEY")

client = genai.Client(api_key=api_key)
chat = client.chats.create(model="gemini-3.6-flash")




# -------------------------
# Main route
# -------------------------

@app.route("/", methods=["GET", "POST"])
def home():

    conversation_id = session.get("conversation_id")

    if request.method == "POST":

        prompt = request.form["prompt"].strip()

        if not prompt:
            return render_template(
                "index.html",
                error="Please enter a prompt."
            )

        if conversation_id is None:

            result = supabase.table("conversations").insert({
                "title": prompt
            }).execute()

            conversation_id = result.data[0]["id"]
            session["conversation_id"] = conversation_id

        # Store user's message
        supabase.table("messages").insert({
            "conversation_id": conversation_id,
            "role": "user",
            "content": prompt
        }).execute()

        try:

            # Ask Gemini
            response = chat.send_message(prompt)

            # Store AI response
            supabase.table("messages").insert({
                "conversation_id": conversation_id,
                "role": "ai",
                "content": response.text
            }).execute()

        except errors.APIError as e:

            print("Gemini API Error:", e)

            return render_template(
                "index.html",
                prompt=prompt,
                error="The AI service is temporarily busy. Please try again."
            )
    # Get all conversations
    conversations = (
        supabase
        .table("conversations")
        .select("*")
        .order("created_at", desc=True)
        .execute()
    ).data

    # Get conversation history from PostgreSQL
    messages = []

    if conversation_id is not None:

        result = (
            supabase
            .table("messages")
            .select("*")
            .eq("conversation_id", conversation_id)
            .order("created_at")
            .execute()
        )

        messages = result.data

    return render_template(
        "index.html",
        messages=messages,
        conversations=conversations
    )

@app.route("/conversation/<int:conversation_id>")
def select_conversation(conversation_id):

    session["conversation_id"] = conversation_id

    return redirect("/")

@app.route("/new-chat")
def new_chat():

    session.pop("conversation_id", None)

    return redirect("/")

if __name__ == "__main__":
    app.run(debug=True)