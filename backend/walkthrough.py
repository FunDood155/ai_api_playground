"""One-time account tour state. Legacy NULL accounts remain exempt forever."""
from backend.dashboard_profile import get_account

STATES = {"pending", "started", "skipped", "completed"}
ACTIONS = {"start": "started", "skip": "skipped", "complete": "completed"}


def tour_preferences(account):
    ready = bool(account) and "tour_status" in account
    state = (account or {}).get("tour_status")
    if not isinstance(state, str) or state not in STATES:
        state = None
    return {"ready": ready, "status": state}


def install_walkthrough_routes(app, database):
    from flask import jsonify, request, session

    @app.route("/walkthrough", methods=["GET", "POST"])
    def walkthrough_status():
        if "user_id" not in session:
            return jsonify(error="Please log in again."), 401
        action = None
        if request.method == "POST":
            if request.content_length is None or request.content_length > 256:
                return jsonify(error="Invalid tour request size."), 400
            data = request.get_json(silent=True)
            if not isinstance(data, dict) or set(data) != {"action"}:
                return jsonify(error="Invalid tour request."), 400
            action = data["action"]
            if not isinstance(action, str) or action not in ACTIONS:
                return jsonify(error="Choose a valid tour action."), 400
        try:
            account = get_account(database(), session["user_id"])
            if account is None:
                return jsonify(error="Please log in again."), 401
            preferences = tour_preferences(account)
            if action is None:
                return jsonify(**preferences)
            if not preferences["ready"]:
                return jsonify(error="Tour progress is unavailable until the guided-tour migration is applied."), 409
            current = preferences["status"]
            # Manual tours do not reset exempt or terminal account history.
            if current is None or current in {"skipped", "completed"}:
                return jsonify(**preferences)
            target = ACTIONS[action]
            if current == target or (current == "started" and action == "start"):
                return jsonify(**preferences)
            if current == "pending" and action == "complete":
                return jsonify(error="Start the tour before completing it."), 409
            result = database().table("users").update({"tour_status": target}).eq(
                "id", session["user_id"]).eq("tour_status", current).execute()
            if not result.data:
                # Concurrent tab won. Re-read instead of overwriting its terminal state.
                latest = get_account(database(), session["user_id"])
                if latest is None:
                    return jsonify(error="Please log in again."), 401
                fresh = tour_preferences(latest)
                if fresh["status"] == current or not fresh["ready"]:
                    raise RuntimeError("Tour update was not confirmed")
                return jsonify(**fresh)
            return jsonify(ready=True, status=target)
        except Exception:
            return jsonify(error="Tour progress could not be confirmed. You can keep using chat and reopen the tour from Help & About."), 503
