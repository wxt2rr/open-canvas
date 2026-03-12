import sqlite3
import json
import time
import uuid
from typing import Optional, Dict, Any, List
from logger import logger

DB_PATH = "resources.db"

class ResourceManager:
    def __init__(self, db_path=DB_PATH):
        self.db_path = db_path
        self._init_db()

    def _init_db(self):
        conn = sqlite3.connect(self.db_path)
        c = conn.cursor()
        c.execute('''
            CREATE TABLE IF NOT EXISTS canvas_resources (
                resource_id TEXT PRIMARY KEY,
                session_id TEXT,
                parent_id TEXT,
                image_url TEXT,
                generation_meta TEXT,
                created_at REAL
            )
        ''')
        conn.commit()
        conn.close()

    def add_resource(self, session_id: str, image_url: str, meta: Dict[str, Any], parent_id: Optional[str] = None, slug_hint: Optional[str] = None) -> str:
        """
        Saves a new resource to the graph.
        Returns the new resource_id.
        """
        if slug_hint:
             # Sanitize slug
             import re
             safe_slug = re.sub(r'[^a-zA-Z0-9_]', '_', slug_hint).strip('_').lower()
             # Truncate if too long
             if len(safe_slug) > 50: safe_slug = safe_slug[:50]
             
             # Create semantic ID: slug_shortuuid
             short_uuid = str(uuid.uuid4())[:8]
             resource_id = f"{safe_slug}_{short_uuid}"
        else:
            resource_id = str(uuid.uuid4())

        created_at = time.time()
        
        # Ensure meta contains essential fields
        if "seed" not in meta:
            meta["seed"] = -1 # Default or unknown
        
        conn = sqlite3.connect(self.db_path)
        c = conn.cursor()
        try:
            c.execute('''
                INSERT INTO canvas_resources (resource_id, session_id, parent_id, image_url, generation_meta, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
            ''', (resource_id, session_id, parent_id, image_url, json.dumps(meta), created_at))
            conn.commit()
            logger.info(f"ResourceManager: Saved resource {resource_id} for session {session_id}")
        except Exception as e:
            logger.error(f"ResourceManager: Error adding resource: {e}")
            resource_id = None
        finally:
            conn.close()
            
        return resource_id

    def get_resource(self, resource_id: str) -> Optional[Dict[str, Any]]:
        """
        Retrieves a resource and its metadata.
        """
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        c = conn.cursor()
        c.execute('SELECT * FROM canvas_resources WHERE resource_id = ?', (resource_id,))
        row = c.fetchone()
        conn.close()
        
        if row:
            data = dict(row)
            data['generation_meta'] = json.loads(data['generation_meta'])
            return data
        return None

    def get_latest_resource(self, session_id: str) -> Optional[Dict[str, Any]]:
        """
        Retrieves the most recently created resource for a session.
        """
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        c = conn.cursor()
        c.execute('SELECT * FROM canvas_resources WHERE session_id = ? ORDER BY created_at DESC LIMIT 1', (session_id,))
        row = c.fetchone()
        conn.close()
        
        if row:
            data = dict(row)
            data['generation_meta'] = json.loads(data['generation_meta'])
            return data
        return None

# Global instance
resource_manager = ResourceManager()
