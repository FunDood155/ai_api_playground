import os

from flask import Flask, render_template, request
from dotenv import load_dotenv
from google import genai
from google.genai import errors

app = Flask(__name__)

load_dotenv()

api_key = os.getenv("GEMINI_API_KEY")

client = genai.Client(api_key=api_key)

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
            response = client.models.generate_content(
                model="gemini-3.6-flash",
                contents=prompt
            )

            return render_template(
                "index.html",
                prompt=prompt,
                response=response.text
            )

        except errors.APIError as e:
            print("Gemini API Error:", e)

            return render_template(
                "index.html",
                prompt=prompt,
                error="The AI service is temporarily busy. Please try again."
            )

    return render_template("index.html")


if __name__ == "__main__":
    app.run(debug=True)