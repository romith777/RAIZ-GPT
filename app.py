import os
import re
import sys
import copy
import queue
import ctypes
import calendar
import secrets
import threading
from datetime import datetime, timezone
import certifi
import torch
import tiktoken
from flask import Flask, request, jsonify
from flask_cors import CORS
from dotenv import load_dotenv
from pymongo import MongoClient
from pymongo.errors import DuplicateKeyError, PyMongoError
from bson import ObjectId
from bson.errors import InvalidId
from werkzeug.security import generate_password_hash, check_password_hash
from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired

from assist_model import setup_assist_model
from assist_test import get_response

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

app = Flask(__name__)
CORS(
    app,
    resources={r"/*": {"origins": "*"}},
    allow_headers=["Content-Type", "Authorization", "ngrok-skip-browser-warning"],
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)

SECRET_PATH = os.path.join(BASE_DIR, ".raiz_secret")
EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
TOKEN_MAX_AGE_SECONDS = 7 * 24 * 60 * 60


def get_secret_key():
    env_secret = os.environ.get("RAIZ_AUTH_SECRET")
    if env_secret:
        return env_secret
    if os.path.exists(SECRET_PATH):
        with open(SECRET_PATH, "r", encoding="utf-8") as f:
            existing = f.read().strip()
            if existing:
                return existing
    generated = secrets.token_hex(32)
    with open(SECRET_PATH, "w", encoding="utf-8") as f:
        f.write(generated)
    return generated


serializer = URLSafeTimedSerializer(get_secret_key())
_mongo_client = None
_mongo_db = None
_users_col = None
_chats_col = None


def get_mongo_db():
    global _mongo_client, _mongo_db
    if _mongo_db is not None:
        return _mongo_db

    mongo_uri = os.environ.get("MONGODB_URI")
    if not mongo_uri:
        raise RuntimeError("MONGODB_URI is not set in environment or .env")

    client_kwargs = {"serverSelectionTimeoutMS": 5000}
    if mongo_uri.startswith("mongodb+srv://") or "tls=true" in mongo_uri.lower() or "ssl=true" in mongo_uri.lower():
        client_kwargs["tlsCAFile"] = certifi.where()

    _mongo_client = MongoClient(mongo_uri, **client_kwargs)
    _mongo_db = _mongo_client.get_default_database(default="raiz_gpt")
    return _mongo_db


def get_users_collection():
    global _users_col
    if _users_col is not None:
        return _users_col

    db = get_mongo_db()
    col = db["users"]
    col.create_index("email", unique=True)
    _users_col = col
    return _users_col


def get_chats_collection():
    global _chats_col
    if _chats_col is not None:
        return _chats_col

    db = get_mongo_db()
    col = db["chats"]
    col.create_index([("user_id", 1), ("updated_at", -1)])
    _chats_col = col
    return _chats_col


def create_token(user_id, email):
    return serializer.dumps({"user_id": user_id, "email": email}, salt="raiz-auth")


def verify_token(token):
    try:
        return serializer.loads(token, salt="raiz-auth", max_age=TOKEN_MAX_AGE_SECONDS)
    except (BadSignature, SignatureExpired):
        return None


# Global variables for model and tokenizer
model = None
model_pool = None
tokenizer = None
device = None
config = None

PLAN_CONCURRENCY_LIMITS = {
    "standard": 1,
    "plus": 1,
    "max": 3,
}
MAX_MODEL_SLOTS = 3
_active_lock = threading.Lock()
_active_user_generations = {}
_active_request_events = {}


def _get_available_ram_gb():
    if os.name == "nt":
        try:
            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]
            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(stat)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
            return stat.ullAvailPhys / 1e9
        except Exception:
            return 0.0
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("MemAvailable:"):
                    kb = int(line.split()[1])
                    return kb / 1e6
    except Exception:
        pass
    return 0.0


class ModelPool:
    """Manages isolated worker slots for concurrent Max-tier inference."""

    def __init__(self, base_model, max_slots=3):
        self.base_model = base_model
        self.base_model.eval()
        self.max_slots = max_slots
        self._init_lock = threading.Lock()
        self._slots = queue.Queue()
        self._slots.put((0, self.base_model))
        for slot_id in range(1, max_slots):
            self._slots.put((slot_id, None))

    def acquire(self, timeout=60):
        slot_id, instance = self._slots.get(timeout=timeout)
        if instance is None:
            with self._init_lock:
                # Allocate an independent deep copy only when sufficient free RAM is available
                if _get_available_ram_gb() >= 2.2:
                    instance = copy.deepcopy(self.base_model)
                    instance.eval()
                else:
                    # Fallback to shared read-only eval() weights to avoid OOM on laptops
                    instance = self.base_model
        return slot_id, instance

    def release(self, slot_id, instance):
        self._slots.put((slot_id, instance))


def init_model():
    global model, model_pool, tokenizer, device, config
    
    if torch.cuda.is_available():
        device = torch.device("cuda")
    elif torch.backends.mps.is_available():
        major, minor = map(int, torch.__version__.split(".")[:2])
        device = torch.device("mps") if (major, minor) >= (2, 9) else torch.device("cpu")
    else:
        device = torch.device("cpu")

    print(f"Using device: {device}")
    
    print("Setting up model...")
    model, config = setup_assist_model(device, model_choice="gpt2-medium (355M)")
    
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))
    model_path = os.path.join(BASE_DIR, "assist_model.pth")
    if os.path.exists(model_path):
        print(f"Loading trained weights from {model_path}...")
        model.load_state_dict(torch.load(model_path, map_location=device, weights_only=True))
    else:
        print(f"Warning: Could not find '{model_path}'. Using base pretrained weights.")

    model.eval()
    model_pool = ModelPool(model, max_slots=MAX_MODEL_SLOTS)
    tokenizer = tiktoken.get_encoding("gpt2")
    print(f"--- Model API Ready (Pool slots: {MAX_MODEL_SLOTS}) ---")

VALID_PLANS = ("standard", "plus", "max")
VALID_BILLING_CYCLES = ("monthly", "yearly")


def _compute_plan_ends_at(start_dt, billing_cycle):
    if billing_cycle == "yearly":
        year = start_dt.year + 1
        month = start_dt.month
    else:
        month = start_dt.month + 1
        year = start_dt.year
        if month > 12:
            month = 1
            year += 1
    day = min(start_dt.day, calendar.monthrange(year, month)[1])
    return start_dt.replace(year=year, month=month, day=day).isoformat()


def serialize_user(user_doc):
    plan = (user_doc.get("plan") or "standard").lower()
    billing_cycle = user_doc.get("billing_cycle")
    plan_ends_at = user_doc.get("plan_ends_at")
    if plan == "standard":
        billing_cycle = None
        plan_ends_at = None
    return {
        "id": str(user_doc["_id"]),
        "name": user_doc["name"],
        "email": user_doc["email"],
        "plan": plan,
        "billingCycle": billing_cycle,
        "planEndsAt": plan_ends_at,
        "planUpdatedAt": user_doc.get("plan_updated_at"),
    }


def get_authenticated_object_id():
    auth_header = request.headers.get('Authorization', '')
    if not auth_header.startswith('Bearer '):
        return None, (jsonify({"error": "Missing authorization token."}), 401)

    token = auth_header[7:].strip()
    payload = verify_token(token)
    if not payload:
        return None, (jsonify({"error": "Session expired or invalid."}), 401)

    try:
        return ObjectId(payload["user_id"]), None
    except (InvalidId, KeyError):
        return None, (jsonify({"error": "Invalid session token."}), 401)


@app.route('/auth/signup', methods=['POST'])
def signup():
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()
    email = (data.get('email') or '').strip().lower()
    password = data.get('password') or ''

    if len(name) < 2:
        return jsonify({"error": "Name must be at least 2 characters."}), 400
    if not EMAIL_REGEX.match(email):
        return jsonify({"error": "Please enter a valid email address."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400

    password_hash = generate_password_hash(password)
    created_at = datetime.now(timezone.utc).isoformat()
    plan = "standard"

    try:
        users_col = get_users_collection()
        result = users_col.insert_one({
            "name": name,
            "email": email,
            "password_hash": password_hash,
            "plan": plan,
            "created_at": created_at,
        })
        user_id = str(result.inserted_id)
    except DuplicateKeyError:
        return jsonify({"error": "An account with this email already exists."}), 409
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB signup error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    token = create_token(user_id, email)
    return jsonify({
        "token": token,
        "user": {
            "id": user_id,
            "name": name,
            "email": email,
            "plan": plan,
            "billingCycle": None,
            "planEndsAt": None,
            "planUpdatedAt": None,
        }
    }), 201


@app.route('/auth/login', methods=['POST'])
def login():
    data = request.get_json(silent=True) or {}
    email = (data.get('email') or '').strip().lower()
    password = data.get('password') or ''

    if not email or not password:
        return jsonify({"error": "Email and password are required."}), 400

    try:
        users_col = get_users_collection()
        user = users_col.find_one({"email": email})
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB login error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid email or password."}), 401

    user_data = serialize_user(user)
    token = create_token(user_data["id"], user_data["email"])
    return jsonify({
        "token": token,
        "user": user_data
    })


@app.route('/auth/me', methods=['GET'])
def me():
    obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    try:
        users_col = get_users_collection()
        user = users_col.find_one({"_id": obj_id}, {"password_hash": 0})
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB session error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    if not user:
        return jsonify({"error": "User not found."}), 404

    return jsonify({"user": serialize_user(user)})


@app.route('/auth/plan', methods=['POST'])
def update_plan():
    obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    data = request.get_json(silent=True) or {}
    plan = (data.get('plan') or '').strip().lower()
    if plan not in VALID_PLANS:
        return jsonify({"error": "Invalid plan. Choose standard, plus, or max."}), 400

    now = datetime.now(timezone.utc)
    if plan == "standard":
        billing_cycle = None
        plan_ends_at = None
    else:
        raw_billing = data.get('billingCycle') or data.get('billing') or 'monthly'
        billing_cycle = str(raw_billing).strip().lower()
        if billing_cycle not in VALID_BILLING_CYCLES:
            return jsonify({"error": "Invalid billing cycle. Choose monthly or yearly."}), 400
        plan_ends_at = _compute_plan_ends_at(now, billing_cycle)

    try:
        users_col = get_users_collection()
        users_col.update_one(
            {"_id": obj_id},
            {
                "$set": {
                    "plan": plan,
                    "billing_cycle": billing_cycle,
                    "plan_ends_at": plan_ends_at,
                    "plan_updated_at": now.isoformat(),
                }
            }
        )
        user = users_col.find_one({"_id": obj_id}, {"password_hash": 0})
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB plan update error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    if not user:
        return jsonify({"error": "User not found."}), 404

    return jsonify({"user": serialize_user(user)})


@app.route('/auth/profile', methods=['PATCH'])
def update_profile():
    obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()
    if len(name) < 2:
        return jsonify({"error": "Name must be at least 2 characters."}), 400

    try:
        users_col = get_users_collection()
        users_col.update_one({"_id": obj_id}, {"$set": {"name": name}})
        user = users_col.find_one({"_id": obj_id}, {"password_hash": 0})
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB profile update error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    if not user:
        return jsonify({"error": "User not found."}), 404

    return jsonify({"user": serialize_user(user)})


def sanitize_chat_title(raw_title, fallback="New chat"):
    words = re.findall(r"[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*", (raw_title or "").strip())
    if not words:
        return fallback
    return " ".join(words[:3])


def serialize_chat_summary(doc):
    return {
        "id": str(doc["_id"]),
        "title": doc.get("title") or "New chat",
        "created_at": doc.get("created_at"),
        "updated_at": doc.get("updated_at"),
    }


def serialize_chat_full(doc):
    summary = serialize_chat_summary(doc)
    summary["nodes"] = doc.get("nodes") or {}
    summary["activeLeafId"] = doc.get("activeLeafId")
    return summary


@app.route('/chats', methods=['GET'])
def list_chats():
    user_obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    try:
        chats_col = get_chats_collection()
        cursor = chats_col.find(
            {"user_id": str(user_obj_id)},
            {"nodes": 0}
        ).sort("updated_at", -1)
        chats = [serialize_chat_summary(doc) for doc in cursor]
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB list chats error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    return jsonify({"chats": chats})


@app.route('/chats', methods=['POST'])
def create_chat():
    user_obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    data = request.get_json(silent=True) or {}
    title = sanitize_chat_title(data.get("title"), fallback="New chat")
    nodes = data.get("nodes") if isinstance(data.get("nodes"), dict) else {}
    active_leaf_id = data.get("activeLeafId")
    now = datetime.now(timezone.utc).isoformat()

    doc = {
        "user_id": str(user_obj_id),
        "title": title,
        "nodes": nodes,
        "activeLeafId": active_leaf_id,
        "created_at": now,
        "updated_at": now,
    }

    try:
        chats_col = get_chats_collection()
        result = chats_col.insert_one(doc)
        doc["_id"] = result.inserted_id
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB create chat error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    return jsonify({"chat": serialize_chat_full(doc)}), 201


@app.route('/chats/<chat_id>', methods=['GET'])
def get_chat(chat_id):
    user_obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    try:
        chat_obj_id = ObjectId(chat_id)
    except InvalidId:
        return jsonify({"error": "Invalid chat ID."}), 400

    try:
        chats_col = get_chats_collection()
        doc = chats_col.find_one({"_id": chat_obj_id, "user_id": str(user_obj_id)})
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB get chat error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    if not doc:
        return jsonify({"error": "Chat not found."}), 404

    return jsonify({"chat": serialize_chat_full(doc)})


@app.route('/chats/<chat_id>', methods=['PUT'])
def update_chat(chat_id):
    user_obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    try:
        chat_obj_id = ObjectId(chat_id)
    except InvalidId:
        return jsonify({"error": "Invalid chat ID."}), 400

    data = request.get_json(silent=True) or {}
    updates = {"updated_at": datetime.now(timezone.utc).isoformat()}

    if "title" in data and data.get("title"):
        updates["title"] = sanitize_chat_title(data.get("title"), fallback="New chat")
    if isinstance(data.get("nodes"), dict):
        updates["nodes"] = data["nodes"]
    if "activeLeafId" in data:
        updates["activeLeafId"] = data.get("activeLeafId")

    try:
        chats_col = get_chats_collection()
        res = chats_col.update_one(
            {"_id": chat_obj_id, "user_id": str(user_obj_id)},
            {"$set": updates}
        )
        if res.matched_count == 0:
            return jsonify({"error": "Chat not found."}), 404
        doc = chats_col.find_one({"_id": chat_obj_id, "user_id": str(user_obj_id)})
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB update chat error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    return jsonify({"chat": serialize_chat_full(doc)})


@app.route('/chats/<chat_id>', methods=['PATCH'])
def rename_chat(chat_id):
    user_obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    try:
        chat_obj_id = ObjectId(chat_id)
    except InvalidId:
        return jsonify({"error": "Invalid chat ID."}), 400

    data = request.get_json(silent=True) or {}
    raw_title = " ".join(str(data.get("title") or "").split()).strip()
    if not raw_title:
        return jsonify({"error": "Chat title cannot be empty."}), 400

    clean_title = raw_title[:80]

    try:
        chats_col = get_chats_collection()
        res = chats_col.update_one(
            {"_id": chat_obj_id, "user_id": str(user_obj_id)},
            {"$set": {"title": clean_title}}
        )
        if res.matched_count == 0:
            return jsonify({"error": "Chat not found."}), 404
        doc = chats_col.find_one({"_id": chat_obj_id, "user_id": str(user_obj_id)}, {"nodes": 0})
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB rename chat error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    return jsonify({"chat": serialize_chat_summary(doc)})


@app.route('/chats/<chat_id>', methods=['DELETE'])
def delete_chat(chat_id):
    user_obj_id, err_response = get_authenticated_object_id()
    if err_response:
        return err_response

    try:
        chat_obj_id = ObjectId(chat_id)
    except InvalidId:
        return jsonify({"error": "Invalid chat ID."}), 400

    try:
        chats_col = get_chats_collection()
        res = chats_col.delete_one({"_id": chat_obj_id, "user_id": str(user_obj_id)})
    except (PyMongoError, RuntimeError) as exc:
        print(f"MongoDB delete chat error: {exc}")
        return jsonify({"error": "Service temporarily unavailable. Please try again later."}), 503

    if res.deleted_count == 0:
        return jsonify({"error": "Chat not found."}), 404

    return jsonify({"deleted": True})


def _resolve_chat_actor():
    auth_header = request.headers.get('Authorization', '')
    if auth_header.startswith('Bearer '):
        token = auth_header[7:].strip()
        payload = verify_token(token)
        if payload:
            try:
                obj_id = ObjectId(payload["user_id"])
                user = get_users_collection().find_one({"_id": obj_id}, {"plan": 1})
                if user:
                    plan = (user.get("plan") or "standard").lower()
                    if plan not in PLAN_CONCURRENCY_LIMITS:
                        plan = "standard"
                    return f"user:{obj_id}", plan
            except (InvalidId, KeyError, PyMongoError, RuntimeError):
                pass
    return f"guest:{request.remote_addr or 'local'}", "standard"


@app.route('/chat/cancel', methods=['POST'])
def cancel_chat():
    data = request.get_json(silent=True) or {}
    request_id = data.get('requestId')
    cancel_all = bool(data.get('all'))
    user_key, _ = _resolve_chat_actor()

    cancelled_count = 0
    with _active_lock:
        if cancel_all:
            for req_info in _active_request_events.values():
                if req_info["user_key"] == user_key:
                    req_info["event"].set()
                    cancelled_count += 1
        elif request_id and request_id in _active_request_events:
            req_info = _active_request_events[request_id]
            if req_info["user_key"] == user_key:
                req_info["event"].set()
                cancelled_count += 1

    return jsonify({"cancelled": cancelled_count})


@app.route('/chat', methods=['POST'])
def chat():
    global model, model_pool, tokenizer, device, config
    
    data = request.get_json()
    if not data or 'instruction' not in data:
        return jsonify({"error": "Missing instruction in request body"}), 400
        
    instruction = data.get('instruction', '')
    input_text = data.get('input', '')
    request_id = data.get('requestId') or secrets.token_hex(8)

    user_key, user_plan = _resolve_chat_actor()
    limit = PLAN_CONCURRENCY_LIMITS.get(user_plan, 1)
    cancel_event = threading.Event()

    with _active_lock:
        active_count = _active_user_generations.get(user_key, 0)
        if active_count >= limit:
            if user_plan == "max":
                err_msg = (
                    f"All {limit} parallel model instances are busy on your Max plan. "
                    "Please wait a moment for one to finish or stop an active chat."
                )
            else:
                err_msg = (
                    f"Model is busy in another chat ({active_count}/{limit} active on "
                    f"{user_plan.capitalize()} plan). Upgrade to Max to run up to "
                    f"{PLAN_CONCURRENCY_LIMITS['max']} chats simultaneously."
                )
            return jsonify({
                "error": err_msg,
                "code": "CONCURRENCY_LIMIT_REACHED",
                "plan": user_plan,
                "limit": limit,
            }), 429
        _active_user_generations[user_key] = active_count + 1
        _active_request_events[request_id] = {"event": cancel_event, "user_key": user_key}

    slot_id = None
    worker_model = None
    try:
        if model_pool is not None:
            slot_id, worker_model = model_pool.acquire()
        else:
            worker_model = model

        response = get_response(
            worker_model,
            instruction,
            input_text,
            tokenizer,
            device,
            config,
            cancel_check=cancel_event.is_set,
        )
        if cancel_event.is_set():
            return jsonify({"cancelled": True, "response": ""})
        return jsonify({"response": response, "workerSlot": slot_id})
    except Exception as e:
        print(f"Inference error: {e}")
        return jsonify({"error": "Server error. Please try again later."}), 500
    finally:
        if model_pool is not None and slot_id is not None:
            model_pool.release(slot_id, worker_model)
        with _active_lock:
            _active_request_events.pop(request_id, None)
            remaining = _active_user_generations.get(user_key, 1) - 1
            if remaining <= 0:
                _active_user_generations.pop(user_key, None)
            else:
                _active_user_generations[user_key] = remaining


@app.route('/health', methods=['GET'])
def health_check():
    return jsonify({
        "status": "ok",
        "modelReady": model is not None,
    })


if __name__ == '__main__':
    init_model()
    # Run the microservice on port provided by HF or 7860
    port = int(os.environ.get("PORT", 7860))
    app.run(host='0.0.0.0', port=port, threaded=True)
