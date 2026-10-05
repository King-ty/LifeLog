package app.lifelog.reminderprobe;

/** Single synthetic reminder, with generation fencing and an elapsed-time deadline. */
final class Window {
    static final long DURATION_MS = 60_000;
    final String id, phase;
    final long due, start, deadline;
    Window(String id, String phase, long due, long start, long deadline) {
        this.id = id; this.phase = phase; this.due = due; this.start = start; this.deadline = deadline;
    }
    static Window waiting(String id, long due) { return new Window(id, "waiting", due, 0, 0); }
    boolean accepts(String token, String expected) { return !id.isEmpty() && id.equals(token) && phase.equals(expected); }
    Window activate(String token, long wallNow, long elapsedNow) {
        if (!accepts(token, "waiting") || wallNow < due) return this;
        return new Window(id, "active", due, elapsedNow, elapsedNow + DURATION_MS);
    }
    Window finish(String token, String result) {
        if (!accepts(token, "active")) return this;
        return new Window(id, result, due, start, deadline);
    }
    long remaining(long elapsedNow) { return Math.max(0, Math.min(DURATION_MS, deadline - elapsedNow)); }
}
