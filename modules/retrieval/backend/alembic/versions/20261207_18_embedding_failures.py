"""Record per-chunk embedding failures on index jobs (Phase 2, R-6).

Revision ID: 20261207_18
Revises: 20261003_17
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261207_18"
down_revision: str | None = "20261003_17"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # MySQL TEXT columns cannot carry a literal server default; follow
    # the add-nullable → backfill → tighten pattern of 20261003_17.
    op.add_column(
        "indexjob",
        sa.Column("embedding_failures_json", sa.Text(), nullable=True),
    )
    op.execute(
        "UPDATE indexjob SET embedding_failures_json = '[]' "
        "WHERE embedding_failures_json IS NULL"
    )
    op.alter_column(
        "indexjob",
        "embedding_failures_json",
        existing_type=sa.Text(),
        nullable=False,
    )


def downgrade() -> None:
    op.drop_column("indexjob", "embedding_failures_json")
