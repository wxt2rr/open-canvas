import time
import random
import string

def gen_id(prefix: str = "node") -> str:
    return f"{prefix}-" + ''.join(random.choices(string.ascii_lowercase + string.digits, k=6))

def execute_with_retry(func, max_retries=2, delay=1):
    """
    Executes a function with retries.
    max_retries: number of retries after first failure (total attempts = 1 + max_retries).
    """
    for i in range(max_retries + 1):
        try:
            return func()
        except Exception as e:
            if i == max_retries:
                raise e
            print(f"Operation failed (attempt {i+1}/{max_retries+1}), retrying... Error: {e}")
            time.sleep(delay)
