"""Pipe the read-only SQL's single JSON array to this CSV renderer."""
import csv
import json
import re
import sys

DAYS = ('', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')


def slot(day, hour):
    if day is None and hour is None:
        return ''
    if type(day) is not int or type(hour) is not int or not (1 <= day <= 7 and 0 <= hour <= 23):
        raise ValueError('Invalid date slot')
    return f'{DAYS[day]} {hour:02d}:00'


def cell(value):
    if value is None:
        return ''
    if isinstance(value, str) and value.lstrip().startswith(('=', '+', '-', '@')):
        return "'" + value
    return value


def render(data, out):
    writer = csv.writer(out)
    writer.writerow(['Account', 'Timing status', 'Best time (local)', 'Timezone', 'Weeks of evidence',
                     'Backup time (local)', 'Recorded native first opens', 'Last first open (UTC)',
                     'Recorded native push or email opens', 'Last linked open (UTC)',
                     'Recorded repeat foreground events', 'Last repeat foreground (UTC)',
                     'Verified trial starts', 'Last trial start (UTC)', 'Verified paid starts',
                     'Verified paid renewals', 'Last verified paid event (UTC)',
                     'Native forecast interactions', 'Native beach views', 'Native session log submits',
                     'Native alert creations', 'Native active days (local)', 'Last native action (UTC)',
                     'Matched threaded email replies', 'Last matched reply (UTC)',
                     'Recorded email clicks (unverified)', 'Last recorded click (UTC)',
                     'Active days in last 14 complete local days', 'Active days in prior 14 days',
                     'Days since last scored activity', 'Win-back status', 'Suggested free perk',
                     'Native active duration', 'Social linkage', 'Last week perk'])
    seen = set()
    for row in data:
        if len(row) != 34 or not re.fullmatch(r'Q-[0-9A-F]{16}', row[0]) or row[0] in seen:
            raise ValueError('Invalid or duplicated account row')
        seen.add(row[0])
        label, status, day, hour, zone, weeks, day2, hour2, *signals = row
        writer.writerow(map(cell, [label, status, slot(day, hour), zone, weeks, slot(day2, hour2),
                                   *signals, 'Not measured', 'Not connected', 'Not sent (pilot inactive)']))


if __name__ == '__main__':
    render(json.load(sys.stdin), sys.stdout)
