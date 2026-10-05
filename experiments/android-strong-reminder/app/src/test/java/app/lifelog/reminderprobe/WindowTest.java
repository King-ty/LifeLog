package app.lifelog.reminderprobe;
import org.junit.Test;
import static org.junit.Assert.*;

public class WindowTest {
    @Test public void earlyOrStaleAlarmCannotActivate() {
        Window w = Window.waiting("new", 100);
        assertSame(w, w.activate("old", 101, 3)); assertSame(w, w.activate("new", 99, 3));
    }
    @Test public void duplicateAlarmCannotExtendWindow() {
        Window w = Window.waiting("id", 100).activate("id", 101, 1000);
        assertSame(w, w.activate("id", 150, 2000)); assertEquals(61000, w.deadline);
    }
    @Test public void wallClockIsNotUsedForActiveTimeout() {
        Window w = Window.waiting("id", 100).activate("id", 101, 1000);
        assertEquals(1, w.remaining(60999)); assertEquals(0, w.remaining(61001));
    }
    @Test public void oldActionCannotCompleteSnoozedGeneration() {
        Window w = Window.waiting("new", 100).activate("new", 101, 1000);
        assertSame(w, w.finish("old", "done"));
    }
    @Test public void terminalActionCannotBeRepeated() {
        Window w = Window.waiting("id", 100).activate("id", 101, 1000).finish("id", "done");
        assertSame(w, w.finish("id", "timed_out")); assertSame(w, w.activate("id", 101, 2000));
    }
}
