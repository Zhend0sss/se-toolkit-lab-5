"""Router for analytics endpoints.

Each endpoint performs SQL aggregation queries on the interaction data
populated by the ETL pipeline. All endpoints require a `lab` query
parameter to filter results by lab (e.g., "lab-01").
"""

from sqlmodel import SQLModel, select
from fastapi import APIRouter, Depends, Query
from sqlalchemy import case, distinct, func
from sqlmodel.ext.asyncio.session import AsyncSession

from app.database import get_session
from app.models.interaction import InteractionLog
from app.models.item import ItemRecord
from app.models.learner import Learner

router = APIRouter()


class ScoreBucket(SQLModel):
  """Response model for the score distribution endpoint."""

  bucket: str
  count: int


class PassRate(SQLModel):
  """Response model for the per-task pass rates endpoint."""

  task: str
  avg_score: float
  attempts: int


class TimelinePoint(SQLModel):
  """Response model for the submissions timeline endpoint."""

  date: str
  submissions: int


class GroupPerformance(SQLModel):
  """Response model for the per-group analytics endpoint."""

  group: str
  avg_score: float
  students: int


SCORE_BUCKETS: tuple[str, ...] = ("0-25", "26-50", "51-75", "76-100")


def _lab_title_fragment(lab: str) -> str:
  """Convert a lab slug like `lab-04` into the title fragment `Lab 04`."""

  prefix, separator, suffix = lab.partition("-")
  if separator and prefix.lower() == "lab" and suffix:
    return f"Lab {suffix}"
  return lab.replace("-", " ").title()


async def _get_lab_id(session: AsyncSession, lab: str) -> int | None:
  """Resolve a lab slug to the corresponding item id."""

  title_fragment = _lab_title_fragment(lab)
  statement = (
    select(ItemRecord.id)
    .where(ItemRecord.type == "lab")
    .where(ItemRecord.title.ilike(f"%{title_fragment}%"))
    .limit(1)
  )
  result = await session.exec(statement)
  return result.one_or_none()


@router.get("/scores")
async def get_scores(
    lab: str = Query(..., description="Lab identifier, e.g. 'lab-01'"),
    session: AsyncSession = Depends(get_session),
) -> list[ScoreBucket]:
    """Score distribution histogram for a given lab.

    TODO: Implement this endpoint.
    - Find the lab item by matching title (e.g. "lab-04" → title contains "Lab 04")
    - Find all tasks that belong to this lab (parent_id = lab.id)
    - Query interactions for these items that have a score
    - Group scores into buckets: "0-25", "26-50", "51-75", "76-100"
      using CASE WHEN expressions
    - Return a JSON array:
      [{"bucket": "0-25", "count": 12}, {"bucket": "26-50", "count": 8}, ...]
    - Always return all four buckets, even if count is 0
    """
    lab_id = await _get_lab_id(session, lab)
    if lab_id is None:
      return [ScoreBucket(bucket=bucket, count=0) for bucket in SCORE_BUCKETS]

    bucket_case = case(
      (InteractionLog.score <= 25, "0-25"),
      (InteractionLog.score <= 50, "26-50"),
      (InteractionLog.score <= 75, "51-75"),
      else_="76-100",
    )
    statement = (
      select(bucket_case.label("bucket"), func.count(InteractionLog.id).label("count"))
      .join(ItemRecord, ItemRecord.id == InteractionLog.item_id)
      .where(ItemRecord.parent_id == lab_id)
      .where(ItemRecord.type == "task")
      .where(InteractionLog.score.is_not(None))
      .group_by(bucket_case)
    )
    result = await session.exec(statement)
    counts_by_bucket = {bucket: count for bucket, count in result.all()}
    return [
      ScoreBucket(bucket=bucket, count=counts_by_bucket.get(bucket, 0))
      for bucket in SCORE_BUCKETS
    ]


@router.get("/pass-rates")
async def get_pass_rates(
    lab: str = Query(..., description="Lab identifier, e.g. 'lab-01'"),
    session: AsyncSession = Depends(get_session),
) -> list[PassRate]:
    """Per-task pass rates for a given lab.

    TODO: Implement this endpoint.
    - Find the lab item and its child task items
    - For each task, compute:
      - avg_score: average of interaction scores (round to 1 decimal)
      - attempts: total number of interactions
    - Return a JSON array:
      [{"task": "Repository Setup", "avg_score": 92.3, "attempts": 150}, ...]
    - Order by task title
    """
    lab_id = await _get_lab_id(session, lab)
    if lab_id is None:
      return []

    statement = (
      select(
        ItemRecord.title.label("task"),
        func.round(func.avg(InteractionLog.score), 1).label("avg_score"),
        func.count(InteractionLog.id).label("attempts"),
      )
      .outerjoin(InteractionLog, InteractionLog.item_id == ItemRecord.id)
      .where(ItemRecord.parent_id == lab_id)
      .where(ItemRecord.type == "task")
      .group_by(ItemRecord.id, ItemRecord.title)
      .order_by(ItemRecord.title)
    )
    result = await session.exec(statement)
    return [
      PassRate(
        task=task,
        avg_score=float(avg_score) if avg_score is not None else 0.0,
        attempts=attempts,
      )
      for task, avg_score, attempts in result.all()
    ]


@router.get("/timeline")
async def get_timeline(
    lab: str = Query(..., description="Lab identifier, e.g. 'lab-01'"),
    session: AsyncSession = Depends(get_session),
) -> list[TimelinePoint]:
    """Submissions per day for a given lab.

    TODO: Implement this endpoint.
    - Find the lab item and its child task items
    - Group interactions by date (use func.date(created_at))
    - Count the number of submissions per day
    - Return a JSON array:
      [{"date": "2026-02-28", "submissions": 45}, ...]
    - Order by date ascending
    """
    lab_id = await _get_lab_id(session, lab)
    if lab_id is None:
      return []

    interaction_date = func.date(InteractionLog.created_at)
    statement = (
      select(
        interaction_date.label("date"),
        func.count(InteractionLog.id).label("submissions"),
      )
      .join(ItemRecord, ItemRecord.id == InteractionLog.item_id)
      .where(ItemRecord.parent_id == lab_id)
      .where(ItemRecord.type == "task")
      .group_by(interaction_date)
      .order_by(interaction_date)
    )
    result = await session.exec(statement)
    return [
      TimelinePoint(date=str(interaction_date_value), submissions=submissions)
      for interaction_date_value, submissions in result.all()
    ]


@router.get("/groups")
async def get_groups(
    lab: str = Query(..., description="Lab identifier, e.g. 'lab-01'"),
    session: AsyncSession = Depends(get_session),
) -> list[GroupPerformance]:
    """Per-group performance for a given lab.

    TODO: Implement this endpoint.
    - Find the lab item and its child task items
    - Join interactions with learners to get student_group
    - For each group, compute:
      - avg_score: average score (round to 1 decimal)
      - students: count of distinct learners
    - Return a JSON array:
      [{"group": "B23-CS-01", "avg_score": 78.5, "students": 25}, ...]
    - Order by group name
    """
    lab_id = await _get_lab_id(session, lab)
    if lab_id is None:
      return []

    statement = (
      select(
        Learner.student_group.label("group"),
        func.round(func.avg(InteractionLog.score), 1).label("avg_score"),
        func.count(distinct(InteractionLog.learner_id)).label("students"),
      )
      .join(InteractionLog, InteractionLog.learner_id == Learner.id)
      .join(ItemRecord, ItemRecord.id == InteractionLog.item_id)
      .where(ItemRecord.parent_id == lab_id)
      .where(ItemRecord.type == "task")
      .group_by(Learner.student_group)
      .order_by(Learner.student_group)
    )
    result = await session.exec(statement)
    return [
      GroupPerformance(
        group=student_group,
        avg_score=float(avg_score) if avg_score is not None else 0.0,
        students=students,
      )
      for student_group, avg_score, students in result.all()
    ]
