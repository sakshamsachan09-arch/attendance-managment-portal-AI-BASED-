import os
from fastapi import FastAPI, Depends, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from datetime import datetime, time
import models
import schemas
import crud
from database import engine, get_db

# Create DB tables
models.Base.metadata.create_all(bind=engine)

app = FastAPI(title="AI Based Smart Attendance System")

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# API Endpoints

@app.post("/api/users", response_model=schemas.UserResponse)
def create_user(user: schemas.UserCreate, db: Session = Depends(get_db)):
    db_user = crud.get_user_by_user_id(db, user_id=user.user_id)
    if db_user:
        raise HTTPException(status_code=400, detail="User ID already registered")
    return crud.create_user(db=db, user=user)

@app.get("/api/users", response_model=list[schemas.UserResponse])
def read_users(skip: int = 0, limit: int = 100, db: Session = Depends(get_db)):
    return crud.get_users(db, skip=skip, limit=limit)

@app.delete("/api/users/{user_id}")
def delete_user(user_id: str, db: Session = Depends(get_db)):
    success = crud.delete_user(db, user_id=user_id)
    if not success:
        raise HTTPException(status_code=404, detail="User not found")
    return {"message": "User deleted successfully"}

@app.get("/api/logs", response_model=list[schemas.AttendanceLogResponse])
def read_logs(
    skip: int = 0,
    limit: int = 100,
    user_id: str = Query(None),
    date: str = Query(None, description="Format YYYY-MM-DD"),
    db: Session = Depends(get_db)
):
    return crud.get_logs(db, skip=skip, limit=limit, user_id=user_id, date_str=date)

@app.post("/api/attendance/mark", response_model=schemas.MarkAttendanceResponse)
def mark_attendance(request: schemas.MarkAttendanceRequest, db: Session = Depends(get_db)):
    result = crud.mark_attendance(db, face_descriptor=request.face_descriptor)
    return result

@app.get("/api/stats")
def get_stats(db: Session = Depends(get_db)):
    today = datetime.now().date()
    today_start = datetime.combine(today, time.min)
    today_end = datetime.combine(today, time.max)

    # Total users
    total_users = db.query(models.User).count()

    # Total check-ins today (unique users)
    scanned_today = db.query(models.AttendanceLog.user_id).filter(
        models.AttendanceLog.timestamp >= today_start,
        models.AttendanceLog.timestamp <= today_end
    ).distinct().count()

    # Present today (checked in and not late)
    present_today = db.query(models.AttendanceLog).filter(
        models.AttendanceLog.timestamp >= today_start,
        models.AttendanceLog.timestamp <= today_end,
        models.AttendanceLog.type == "Check-In",
        models.AttendanceLog.status == "Present"
    ).count()

    # Late today (checked in and late)
    late_today = db.query(models.AttendanceLog).filter(
        models.AttendanceLog.timestamp >= today_start,
        models.AttendanceLog.timestamp <= today_end,
        models.AttendanceLog.type == "Check-In",
        models.AttendanceLog.status == "Late"
    ).count()

    # Recent activity logs (last 5)
    recent_logs = crud.get_logs(db, skip=0, limit=5)
    recent_activity = []
    for l in recent_logs:
        recent_activity.append({
            "name": l.name,
            "user_id": l.user_id,
            "type": l.type,
            "status": l.status,
            "time": l.timestamp.strftime("%H:%M:%S")
        })

    # Attendance rate
    attendance_rate = 0
    if total_users > 0:
        attendance_rate = round((scanned_today / total_users) * 100, 1)

    return {
        "total_users": total_users,
        "scanned_today": scanned_today,
        "present_today": present_today,
        "late_today": late_today,
        "attendance_rate": attendance_rate,
        "recent_activity": recent_activity
    }

# Serve frontend
static_dir = os.path.join(os.path.dirname(__file__), "static")
if not os.path.exists(static_dir):
    os.makedirs(static_dir)

# Mount the static directory
app.mount("/static", StaticFiles(directory=static_dir), name="static")

@app.get("/")
def read_root():
    return FileResponse(os.path.join(static_dir, "index.html"))
