import sqlite3
import json
import time
import asyncio
import uuid
from typing import Dict, Any, Optional, List
from datetime import datetime
from enum import Enum

class TaskStatus(str, Enum):
    PENDING = "pending"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"

class QueueManager:
    def __init__(self, db_path="tasks.db"):
        self.db_path = db_path
        self.init_db()

    def init_db(self):
        with sqlite3.connect(self.db_path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY,
                    user_id TEXT,
                    model_id TEXT,
                    task_type TEXT,
                    status TEXT,
                    input_state TEXT,
                    output_result TEXT,
                    error TEXT,
                    cost REAL,
                    created_at TIMESTAMP,
                    updated_at TIMESTAMP
                )
            """)
            conn.commit()

    def enqueue_task(self, task_type: str, model_id: str, input_state: str, user_id: str, cost: float, task_id: str = None) -> str:
        """
        Enqueue a task.
        input_state: JSON string of input state (should include state and next_agent).
        cost: The amount deducted, to be used for refunds if failed.
        """
        if not task_id:
            task_id = str(uuid.uuid4())

        now = datetime.utcnow().isoformat()
        
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "INSERT INTO tasks (id, user_id, model_id, task_type, status, input_state, cost, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (task_id, user_id, model_id, task_type, TaskStatus.PENDING, input_state, cost, now, now)
            )
            conn.commit()
        return task_id

    def get_pending_task(self) -> Optional[Dict[str, Any]]:
        """
        Get the next pending task.
        Simple FIFO for now.
        """
        with sqlite3.connect(self.db_path) as conn:
            conn.row_factory = sqlite3.Row
            cursor = conn.execute(
                "SELECT * FROM tasks WHERE status = ? ORDER BY created_at ASC LIMIT 1",
                (TaskStatus.PENDING,)
            )
            row = cursor.fetchone()
            if row:
                return dict(row)
        return None

    def mark_processing(self, task_id: str):
        now = datetime.utcnow().isoformat()
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?",
                (TaskStatus.PROCESSING, now, task_id)
            )
            conn.commit()

    def complete_task(self, task_id: str, result: Dict[str, Any]):
        now = datetime.utcnow().isoformat()
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "UPDATE tasks SET status = ?, output_result = ?, updated_at = ? WHERE id = ?",
                (TaskStatus.COMPLETED, json.dumps(result), now, task_id)
            )
            conn.commit()

    def fail_task(self, task_id: str, error: str):
        now = datetime.utcnow().isoformat()
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "UPDATE tasks SET status = ?, error = ?, updated_at = ? WHERE id = ?",
                (TaskStatus.FAILED, error, now, task_id)
            )
            conn.commit()

    def get_task(self, task_id: str) -> Optional[Dict[str, Any]]:
        with sqlite3.connect(self.db_path) as conn:
            conn.row_factory = sqlite3.Row
            cursor = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,))
            row = cursor.fetchone()
            if row:
                return dict(row)
        return None
    
    def get_tasks_by_ids(self, task_ids: List[str]) -> List[Dict[str, Any]]:
        if not task_ids:
            return []
        
        placeholders = ','.join('?' * len(task_ids))
        with sqlite3.connect(self.db_path) as conn:
            conn.row_factory = sqlite3.Row
            cursor = conn.execute(f"SELECT * FROM tasks WHERE id IN ({placeholders})", task_ids)
            return [dict(row) for row in cursor.fetchall()]

# Rate Limiter
class RateLimiter:
    def __init__(self):
        # provider_id -> { "tokens": float, "last_update": timestamp, "rate": float, "capacity": float }
        self.buckets = {}
        # Default limits (can be configured)
        self.default_rate = 2.0  # requests per second
        self.default_capacity = 5.0

    def get_bucket(self, provider_id: str, rate: float = None):
        if provider_id not in self.buckets:
            r = rate if rate is not None else self.default_rate
            c = max(self.default_capacity, r * 2)
            self.buckets[provider_id] = {
                "tokens": c,
                "last_update": time.time(),
                "rate": r,
                "capacity": c
            }
        elif rate is not None and self.buckets[provider_id]["rate"] != rate:
            # Update rate if changed
            bucket = self.buckets[provider_id]
            bucket["rate"] = rate
            bucket["capacity"] = max(self.default_capacity, rate * 2)
            # Adjust tokens if they exceed new capacity
            if bucket["tokens"] > bucket["capacity"]:
                bucket["tokens"] = bucket["capacity"]
                
        return self.buckets[provider_id]

    async def acquire(self, provider_id: str, rate: float = None):
        """
        Wait until a token is available.
        """
        bucket = self.get_bucket(provider_id, rate)
        while True:
            now = time.time()
            elapsed = now - bucket["last_update"]
            
            # Refill tokens
            bucket["tokens"] = min(bucket["capacity"], bucket["tokens"] + elapsed * bucket["rate"])
            bucket["last_update"] = now
            
            if bucket["tokens"] >= 1:
                bucket["tokens"] -= 1
                return
            
            # Wait for enough tokens
            wait_time = (1 - bucket["tokens"]) / bucket["rate"]
            await asyncio.sleep(wait_time)

