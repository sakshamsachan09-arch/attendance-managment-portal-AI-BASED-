from pydantic import BaseModel, Field
from datetime import datetime
from typing import List, Optional

class UserBase(BaseModel):
    user_id: str = Field(..., description="Unique employee or student ID")
    name: str = Field(..., description="Full name of the user")
    department: str = Field(..., description="Department or section name")
    role: str = Field(..., description="Role, e.g., Student, Employee, Admin")

class UserCreate(UserBase):
    face_descriptor: List[float] = Field(..., description="128-dimensional face embedding array")

class UserResponse(UserBase):
    id: int
    created_at: datetime

    class Config:
        from_attributes = True

class AttendanceLogResponse(BaseModel):
    id: int
    user_id: str
    name: Optional[str] = None  # To be populated from User table when returning to client
    timestamp: datetime
    status: str
    type: str

    class Config:
        from_attributes = True

class MarkAttendanceRequest(BaseModel):
    face_descriptor: List[float] = Field(..., description="128-dimensional face embedding captured from scanner")

class MarkAttendanceResponse(BaseModel):
    success: bool
    message: str
    user_id: Optional[str] = None
    name: Optional[str] = None
    type: Optional[str] = None
    timestamp: Optional[str] = None
