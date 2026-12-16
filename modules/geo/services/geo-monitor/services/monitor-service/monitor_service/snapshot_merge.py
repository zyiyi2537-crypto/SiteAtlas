"""Field-wise, idempotent merge for sparse daily replays and rotation copies."""
from datetime import datetime, timezone

EVIDENCE_FIELDS = ('raw_response', 'citations', 'mentioned_brands', 'products')


def _revision(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return parsed.astimezone(timezone.utc) if parsed.tzinfo else None
    except ValueError:
        return None


def merge_snapshot(existing, incoming, *, source='', saved_at=None):
    """Local write times are not upstream corrections. A dated revision can
    explicitly clear a list; an undated empty copy cannot erase real evidence.
    Keep the winning field's provenance when the same content is replayed.
    """
    before = existing if isinstance(existing, dict) else {}
    after = incoming if isinstance(incoming, dict) else {}
    result = {**before, **after}
    fields = dict(before['evidence_fields']) if isinstance(before.get('evidence_fields'), dict) else {}
    metadata = after.get('evidence_fields') if isinstance(after.get('evidence_fields'), dict) else {}
    result.pop('evidence_fields', None)
    for field in EVIDENCE_FIELDS:
        old, new = before.get(field), after.get(field)
        text = field == 'raw_response'
        valid = (isinstance(new, str) and bool(new.strip())) if text else isinstance(new, list)
        previous = fields.get(field) if isinstance(fields.get(field), dict) else {}
        supplied = metadata.get(field) if isinstance(metadata.get(field), dict) else {}
        old_revision = _revision(previous.get('updated_at', before.get(field+'_updated_at', before.get('updated_at'))))
        revision = _revision(supplied.get('updated_at', after.get(field+'_updated_at', after.get('updated_at'))))
        newer = revision is not None and (not old_revision or revision > old_revision)
        keep = not valid or (old is not None and not newer and (
            old == new or old_revision is not None or (old and not new)
            or (old and source == 'rotation' and previous.get('source') == 'replay')))
        if keep:
            if field in before:
                result[field] = old
                # An unrelated correction to a legacy snapshot must not advance
                # the timestamp of every field that was absent from the update.
                if not previous and (old_revision or after.get('updated_at')):
                    fields[field] = {'source': 'legacy', 'saved_at': None,
                                     'updated_at': old_revision.isoformat() if old_revision else None}
                if field+'_updated_at' in after:
                    result.pop(field+'_updated_at', None)
                    if field+'_updated_at' in before:
                        result[field+'_updated_at'] = before[field+'_updated_at']
            elif field in after and after[field] is not None:
                result.pop(field, None)
            continue
        if source or supplied or revision:
            fields[field] = {'source': supplied.get('source') or source,
                             'saved_at': supplied.get('saved_at') or saved_at,
                             'updated_at': revision.isoformat() if revision else None}
    if fields:
        result['evidence_fields'] = fields
    if before.get('video_archive_status') == 'saved' or (
            before.get('video_archive_status') in ('unavailable', 'storage_limit', 'expired', 'too_large', 'untrusted')
            and after.get('video_archive_status') in (None, 'missing', 'pending')):
        result.update({k: v for k, v in before.items() if k.startswith('video_archive')})
    # SiteAtlas G-5: screenshot archive records get the same protection as
    # video; a sparse incoming copy must not downgrade a saved screenshot.
    if before.get('screenshot_archive_status') == 'saved' or (
            before.get('screenshot_archive_status') in ('unavailable', 'storage_limit', 'expired', 'too_large')
            and after.get('screenshot_archive_status') in (None, 'missing', 'pending')):
        result.update({k: v for k, v in before.items() if k.startswith('screenshot_archive')})
    return result
