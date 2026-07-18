import json
import math
from datetime import datetime, time
from sqlalchemy.orm import Session
from sqlalchemy import and_, desc
import models
import schemas

# Threshold for face-api.js euclidean distance (0.6 is default, 0.5 is more strict)
FACE_MATCH_THRESHOLD = 0.55

# Configurable check-in late start time (9:00 AM)
LATE_TIME_THRESHOLD = time(9, 0, 0)

def get_users(db: Session, skip: int = 0, limit: int = 100):
    return db.query(models.User).offset(skip).limit(limit).all()

def get_user_by_user_id(db: Session, user_id: str):
    return db.query(models.User).filter(models.User.user_id == user_id).first()

def create_user(db: Session, user: schemas.UserCreate):
    db_user = models.User(
        user_id=user.user_id,
        name=user.name,
        department=user.department,
        role=user.role,
        face_descriptor=json.dumps(user.face_descriptor)
    )
    db.add(db_user)
    db.commit()
    db.refresh(db_user)
    return db_user

def delete_user(db: Session, user_id: str):
    db_user = get_user_by_user_id(db, user_id)
    if db_user:
        db.delete(db_user)
        db.commit()
        return True
    return False

def get_logs(db: Session, skip: int = 0, limit: int = 100, user_id: str = None, date_str: str = None):
    query = db.query(models.AttendanceLog)
    
    if user_id:
        query = query.filter(models.AttendanceLog.user_id == user_id)
    
    if date_str:
        try:
            target_date = datetime.strptime(date_str, "%Y-%m-%d").date()
            query = query.filter(
                and_(
                    models.AttendanceLog.timestamp >= datetime.combine(target_date, time.min),
                    models.AttendanceLog.timestamp <= datetime.combine(target_date, time.max)
                )
            )
        except ValueError:
            pass  # Invalid date format, ignore filter
            
    # Join with User to include the name, ordered by timestamp descending
    logs = query.order_by(desc(models.AttendanceLog.timestamp)).offset(skip).limit(limit).all()
    
    # Populate names
    response_logs = []
    for log in logs:
        user = db.query(models.User).filter(models.User.user_id == log.user_id).first()
        log_res = schemas.AttendanceLogResponse.from_orm(log)
        log_res.name = user.name if user else "Deleted User"
        response_logs.append(log_res)
        
    return response_logs

def calculate_euclidean_distance(vec1, vec2):
    if len(vec1) != len(vec2):
        return float('inf')
    return math.sqrt(sum((v1 - v2) ** 2 for v1, v2 in zip(vec1, vec2)))

def recognize_face(db: Session, face_descriptor: list):
    users = db.query(models.User).all()
    if not users:
        return None, float('inf')
        
    min_distance = float('inf')
    matched_user = None
    
    for user in users:
        try:
            stored_descriptor = json.loads(user.face_descriptor)
            distance = calculate_euclidean_distance(face_descriptor, stored_descriptor)
            if distance < min_distance:
                min_distance = distance
                matched_user = user
        except Exception:
            continue
            
    if min_distance <= FACE_MATCH_THRESHOLD:
        return matched_user, min_distance
        
    return None, min_distance

def mark_attendance(db: Session, face_descriptor: list):
    # 1. Recognize face
    matched_user, distance = recognize_face(db, face_descriptor)
    if not matched_user:
        return {
            "success": False,
            "message": f"Face not recognized (Closest match: {distance:.2f}, threshold: {FACE_MATCH_THRESHOLD})"
        }
        
    # 2. Check today's logs for this user to determine if Check-In or Check-Out
    today = datetime.now().date()
    today_start = datetime.combine(today, time.min)
    today_end = datetime.combine(today, time.max)
    
    last_log = db.query(models.AttendanceLog).filter(
        and_(
            models.AttendanceLog.user_id == matched_user.user_id,
            models.AttendanceLog.timestamp >= today_start,
            models.AttendanceLog.timestamp <= today_end
        )
    ).order_by(desc(models.AttendanceLog.timestamp)).first()
    
    # Simple Toggle logic: Alternating Check-In and Check-Out
    # If no logs today, it's Check-In. If last log was Check-In, it's Check-Out.
    # If last log was Check-Out, we check in again.
    log_type = "Check-In"
    if last_log and last_log.type == "Check-In":
        log_type = "Check-Out"
        
    # 3. Determine status (Late vs Present)
    # Status is mainly relevant for Check-In
    status = "Present"
    now_time = datetime.now().time()
    
    if log_type == "Check-In":
        if now_time > LATE_TIME_THRESHOLD:
            status = "Late"
            
    # 4. Create new attendance log
    db_log = models.AttendanceLog(
        user_id=matched_user.user_id,
        status=status,
        type=log_type
    )
    db.add(db_log)
    db.commit()
    db.refresh(db_log)
    
    return {
        "success": True,
        "message": f"Welcome {matched_user.name}! Successfully marked {log_type}.",
        "user_id": matched_user.user_id,
        "name": matched_user.name,
        "type": log_type,
        "timestamp": db_log.timestamp.strftime("%Y-%m-%d %H:%M:%S")
    }
