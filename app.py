import os
#Passwd hashing
from werkzeug.security import generate_password_hash, check_password_hash

#Load env stuff
from dotenv import load_dotenv
load_dotenv()

#Gemini api key and model
from google import genai
from google.genai import errors, types
api_key = os.getenv("GEMINI_API_KEY")
client = genai.Client(
    api_key=api_key,
    http_options=types.HttpOptions(timeout=120000)
)

#Supabase Postgre SQL database
from supabase import create_client
from postgrest.exceptions import APIError as PostgrestAPIError
supabase_url = os.getenv("SUPABASE_URL")
supabase_key = os.getenv("SUPABASE_KEY")
supabase = create_client(supabase_url, supabase_key)

#Flask app
from flask import Flask, render_template, request, session, redirect, jsonify
app = Flask(__name__)
app.secret_key = os.getenv("FLASK_SECRET_KEY")
if not app.secret_key:
    raise RuntimeError("FLASK_SECRET_KEY is missing from the environment.")

def create_conversation_chat(conversation_id, user_id):
    # Confirm that this conversation belongs to the logged-in user
    conversation = (
        supabase
        .table("conversations")
        .select("id")
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .execute()
    )

    if not conversation.data:
        raise PermissionError("Conversation not found.")

    # Load only this conversation's saved messages
    result = (
        supabase
        .table("messages")
        .select("role, content, status")
        .eq("conversation_id", conversation_id)
        .order("id")
        .execute()
    )


    history = []
    pending_user_message = None

    for message in result.data:
        if message["role"] == "user":
            if message["status"] == "completed":
                pending_user_message = message["content"]
            else:
                pending_user_message = None

        elif message["role"] == "ai":
            # Add only complete user/AI turns.
            if pending_user_message is not None:
                history.append(
                    types.Content(
                        role="user",
                        parts=[
                            types.Part.from_text(
                                text=pending_user_message
                            )
                        ]
                    )
                )

                history.append(
                    types.Content(
                        role="model",
                        parts=[
                            types.Part.from_text(
                                text=message["content"]
                            )
                        ]
                    )
                )

                pending_user_message = None

    return client.chats.create(
        model="gemini-3.6-flash",
        history=history
    )

@app.route("/", methods=["GET", "POST"])
def home():
    if "user_id" not in session:
        if request.method == "POST":
            return jsonify({"error": "Please log in again."}), 401
        return redirect("/login")

    conversation_id = session.get("conversation_id")
    error = None

    if request.method == "POST":
        prompt = request.form.get("prompt", "").strip()

        if not prompt:
            return jsonify({"error": "Please enter a prompt."}), 400

        is_new_conversation = conversation_id is None

        if is_new_conversation:
            result = supabase.table("conversations").insert({
                "title": prompt,
                "user_id": session["user_id"]
            }).execute()

            conversation_id = result.data[0]["id"]
            session["conversation_id"] = conversation_id

        else:
            ownership = (
                supabase.table("conversations")
                .select("id")
                .eq("id", conversation_id)
                .eq("user_id", session["user_id"])
                .execute()
            )

            if not ownership.data:
                return jsonify({
                    "error": "Conversation not found."
                }), 404

        # Save the user's prompt
        try:
            result = supabase.table("messages").insert({
                "conversation_id": conversation_id,
                "role": "user",
                "content": prompt,
                "status": "pending"
            }).execute()

        except PostgrestAPIError as e:
            if e.code == "23505":
                return jsonify({
                    "error": "Another message is already being processed in this conversation. Please wait."
                }), 409

            raise

        message_id = result.data[0]["id"]

        try:
            chat = create_conversation_chat(
                conversation_id,
                session["user_id"]
            )
            response = chat.send_message(prompt)

            # Atomically save the AI reply and complete the prompt
            completion = supabase.rpc("complete_ai_prompt", {
                "p_message_id": message_id,
                "p_conversation_id": conversation_id,
                "p_reply": response.text
            }).execute()

            if completion.data is not True:
                return jsonify({
                    "error": "This request has expired. Please send it again."
                }), 409

            # Return data instead of redirecting/reloading
            return jsonify({
                "conversation_id": conversation_id,
                "conversation_title": prompt,
                "is_new_conversation": is_new_conversation,
                "user_message": prompt,
                "ai_message": response.text
            })

        except PermissionError:
            supabase.table("messages").update({
                "status": "failed"
            }).eq("id", message_id).eq("status", "pending").execute()

            return jsonify({
                "error": "Conversation not found."
            }), 404

        except errors.APIError as e:
            print("Gemini API Error:", e)

            # Mark the user prompt as failed
            supabase.table("messages").update({
                "status": "failed"
            }).eq("id", message_id).eq("status", "pending").execute()

            status_code = e.code

            if status_code == 404:
                error_message = "The selected AI model is unavailable."

            elif status_code == 429:
                error_message = "API quota exceeded. Please try again later."

            elif status_code == 503:
                error_message = "The AI service is temporarily busy. Please try again."

            else:
                error_message = "An unexpected AI service error occurred."

            return jsonify({
                "conversation_id": conversation_id,
                "conversation_title": prompt,
                "is_new_conversation": is_new_conversation,
                "user_message": prompt,
                "error": error_message
            }), status_code if status_code in (404, 429, 503) else 502

        except Exception as e:
            print("Unexpected backend error:", e)

            supabase.table("messages").update({
                "status": "failed"
            }).eq("id", message_id).eq("status", "pending").execute()

            return jsonify({
                "conversation_id": conversation_id,
                "conversation_title": prompt,
                "is_new_conversation": is_new_conversation,
                "user_message": prompt,
                "error": "An unexpected server error occurred. Please try again."
            }), 500
        
    # GET: load the page and conversation history
    conversations = (
        supabase
        .table("conversations")
        .select("*")
        .eq("user_id", session["user_id"])
        .order("created_at", desc=True)
        .execute()
    ).data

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

    error = session.pop("error", error)

    return render_template(
        "index.html",
        messages=messages,
        conversations=conversations,
        conversation_id=conversation_id,
        error=error
    )

@app.route("/register", methods=["GET", "POST"])
def register():

    if request.method == "POST":

        username = request.form["username"].strip()
        password = request.form["password"]

        password_hash = generate_password_hash(password)

        supabase.table("users").insert({
            "username": username,
            "password_hash": password_hash
        }).execute()

        return redirect("/login")

    return render_template("register.html")

@app.route("/login", methods=["GET", "POST"])
def login():

    if request.method == "POST":

        username = request.form["username"].strip()
        password = request.form["password"]

        # Find the user in the users table
        result = (
            supabase
            .table("users")
            .select("*")
            .eq("username", username)
            .execute()
        )

        # Username doesn't exist
        if not result.data:
            return render_template(
                "login.html",
                error="Invalid username or password."
            )

        user = result.data[0]

        # Check password against stored hash
        if not check_password_hash(user["password_hash"], password):
            return render_template(
                "login.html",
                error="Invalid username or password."
            )

        # Login successful
        session["user_id"] = user["id"]
        session["username"] = user["username"]

        session.pop("conversation_id", None)

        return redirect("/")

    return render_template("login.html")

@app.route("/logout")
def logout():

    session.clear()

    return redirect("/login")

@app.route("/conversation/<int:conversation_id>")
def select_conversation(conversation_id):

    if "user_id" not in session:
        return redirect("/login")

    result = (
        supabase
        .table("conversations")
        .select("id")
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )

    if not result.data:
        return "Conversation not found.", 404

    session["conversation_id"] = conversation_id

    return redirect("/")

@app.route("/new-chat")
def new_chat():

    session.pop("conversation_id", None)

    return redirect("/")

@app.route("/rename-conversation/<int:conversation_id>", methods=["POST"])
def rename_conversation(conversation_id):

    if "user_id" not in session:
        return redirect("/login")

    new_title = request.form["title"].strip()

    if not new_title:
        return redirect("/")

    (
        supabase
        .table("conversations")
        .update({"title": new_title})
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )

    return redirect("/")

@app.route("/delete-conversation/<int:conversation_id>", methods=["POST"])
def delete_conversation(conversation_id):

    if "user_id" not in session:
        return redirect("/login")

    (
        supabase
        .table("conversations")
        .delete()
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )

    # If the deleted conversation was currently open
    if session.get("conversation_id") == conversation_id:
        session.pop("conversation_id", None)

    return redirect("/")

from livereload import Server
if __name__ == "__main__":
    server = Server(app)
    server.watch("templates/")
    server.watch("static/")
    server.serve(port=5000, debug=True)