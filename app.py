import os

from flask import Flask, render_template, request
from dotenv import load_dotenv
from google import genai
from google.genai import errors
from supabase import create_client

app = Flask(__name__)

load_dotenv()

supabase_url = os.getenv("SUPABASE_URL")
supabase_key = os.getenv("SUPABASE_KEY")
supabase = create_client(supabase_url, supabase_key)

api_key = os.getenv("GEMINI_API_KEY")

client = genai.Client(api_key=api_key)
chat = client.chats.create(model="gemini-3.6-flash")
conversation = []

@app.route("/", methods=["GET", "POST"])
def home():

    if request.method == "POST":

        prompt = request.form["prompt"].strip()

        if not prompt:
            return render_template(
                "index.html",
                error="Please enter a prompt."
            )

        try:
            response = chat.send_message(prompt)

            conversation.append({
                "role": "user",
                "content": prompt
            })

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
    data = supabase.table("conversations").select("*").execute()
    print(data.data)
    return render_template("index.html")


if __name__ == "__main__":
    app.run(debug=True)