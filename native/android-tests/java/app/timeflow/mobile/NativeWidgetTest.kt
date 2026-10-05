package app.timeflow.mobile

import android.content.Intent
import android.net.Uri
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.QuickEntryStore
import app.timeflow.mobilehost.QuickEntry
import app.timeflow.mobilehost.R
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class NativeWidgetTest {
    private fun view(entry: String? = null) = JSONObject().put("workspaceId", "synthetic-workspace")
        .put("entryId", entry ?: JSONObject.NULL).put("startedAt", if (entry == null) JSONObject.NULL else "2026-09-20T01:00:00Z")
        .put("title", "Synthetic widget").put("subtitle", "Test category").put("color", "#5B5FEF")
        .put("labels", JSONObject().put("start", "Start").put("stop", "Stop").put("note", "Note").put("quick", "Quick").put("hint", "Test"))
    @Test fun durableMailboxRejectsForgedIdsAndDeduplicatesRecreation() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "widget-test-" + UUID.randomUUID()
        val store = QuickEntryStore(context, name)
        try {
            store.publish(view())
            val token = store.token()!!
            assertFalse(store.accept(Intent("app.timeflow.WIDGET").setData(Uri.parse("lifelog-widget://action/forged"))))
            assertNull(store.peek())
            val intent = Intent("app.timeflow.WIDGET").setData(Uri.parse("lifelog-widget://action/$token"))
            assertTrue(store.accept(intent, 1000))
            assertTrue(store.accept(intent, 2000))
            val reopened = QuickEntryStore(context, name)
            assertEquals("1970-01-01T00:00:01Z", reopened.peek()!!.getString("at"))
            assertEquals(token, reopened.peek()!!.getString("id"))
            // A fresh display must not delete an accepted command before ACK.
            reopened.publish(view("new-entry"))
            assertEquals(token, reopened.peek()!!.getString("id"))
            assertFalse(reopened.accept(intent))
            reopened.acknowledge("not-the-request")
            assertNotNull(reopened.peek())
            reopened.acknowledge(token)
            assertNull(reopened.peek())
            assertNotEquals(token, reopened.token())
        } finally { context.getSharedPreferences(name, 0).edit().clear().commit() }
    }
    @Test fun shortcutRequestsOnlyNavigateAndQueueSurvivesRestart() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "widget-test-" + UUID.randomUUID()
        val store = QuickEntryStore(context, name)
        try {
            assertTrue(store.accept(Intent("app.timeflow.NOTE")))
            val first = store.peek()!!
            assertEquals("note", first.getString("kind"))
            assertFalse(first.has("workspaceId"))
            assertTrue(store.accept(Intent("app.timeflow.QUICK")))
            val reopened = QuickEntryStore(context, name)
            reopened.acknowledge(first.getString("id"))
            assertEquals("quick", reopened.peek()!!.getString("kind"))
            reopened.acknowledge(reopened.peek()!!.getString("id"))
            assertNull(reopened.peek())
        } finally { context.getSharedPreferences(name, 0).edit().clear().commit() }
    }
    @Test fun allThreeCardsRenderAndLegacyStatisticsReappliesTheSameCombinedDesign() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val prefs = context.getSharedPreferences("lifelog-widget", 0)
        val old = prefs.all.mapValues { it.value as String }
        try {
            val entry = QuickEntry(context)
            val rows=org.json.JSONArray()
            val colors=listOf("#5B5FEF","#F3A448","#22A699","#B16CBD")
            for(i in 0..3) rows.put(JSONObject().put("name",listOf("工作","学习","生活","休息")[i]).put("color",colors[i]).put("duration","1:00").put("fraction",0.25))
            val stats=JSONObject().put("totalText","4:00").put("totalMs",14400000).put("rows",rows)
                .put("labels",JSONObject().put("unit","投入（时:分）").put("empty","这一天还没有记录"))
            val agenda=JSONObject().put("dateText","9/28 周一").put("remaining","").put("labels",JSONObject())
                .put("rows",org.json.JSONArray().put(JSONObject().put("title","完成 LifeLog 桌面卡片").put("time","09:00–10:00").put("badge","进行中").put("color",colors[0]))
                .put(JSONObject().put("title","读书与随记").put("time","14:00–15:00").put("badge","下一项").put("color",colors[1])))
            val note=JSONObject().put("text","记下此刻的想法。今天把时间留给重要的人和事，留下值得回看的生活片段。很长的内容会自动省略。").put("timestamp","2026.09.28").put("labels",JSONObject())
            entry.store.publish(view("active").put("statistics",stats).put("agenda",agenda).put("latestNote",note))
            InstrumentationRegistry.getInstrumentation().runOnMainSync {
                val density=context.resources.displayMetrics.density
                for(kind in listOf("combined","compact","agenda","note")) for(heightDp in listOf(150,164)) {
                    val views=when(kind) {"agenda"->entry.agendaViews();"note"->entry.noteViews();else->entry.remoteViews(kind=="compact")}
                    val width=(when(kind){"note"->160;"compact"->200;else->312}*density).toInt()
                    val height=(heightDp*density).toInt()
                    val root=views.apply(context,FrameLayout(context)) as android.view.ViewGroup
                    root.measure(android.view.View.MeasureSpec.makeMeasureSpec(width,android.view.View.MeasureSpec.EXACTLY),android.view.View.MeasureSpec.makeMeasureSpec(height,android.view.View.MeasureSpec.EXACTLY));root.layout(0,0,width,height)
                    val surface=if(kind=="note") root else root.findViewById<android.view.View>(if(kind=="agenda") R.id.agenda_body else R.id.widget_surface)
                    if(kind!="note") {
                        val caption=root.findViewById<TextView>(R.id.widget_caption)
                        assertTrue("$kind caption must sit below the card",caption.top>=surface.bottom)
                        assertEquals("$kind caption must remain readable",0,caption.layout.getEllipsisCount(0))
                    }
                    val ids=when(kind){"agenda"->listOf(R.id.agenda_heading,R.id.agenda_new_plan_button,R.id.agenda_new_task_button,R.id.agenda_title2);"note"->listOf(R.id.note_excerpt,R.id.note_write);"compact"->listOf(R.id.card_action,R.id.card_manual,R.id.card_name4,R.id.card_ring);else->listOf(R.id.card_action,R.id.card_manual,R.id.card_name4,R.id.card_ring)}
                    for(id in ids){val child=root.findViewById<android.view.View>(id);val rect=android.graphics.Rect();child.getDrawingRect(rect);root.offsetDescendantRectToMyCoords(child,rect)
                        assertTrue("$kind $id outside: $rect",rect.left>=surface.left+surface.paddingLeft && rect.right<=surface.right-surface.paddingRight && rect.bottom<=surface.bottom-surface.paddingBottom && rect.top>=surface.top+surface.paddingTop)
                        assertTrue("$kind $id collapsed",child.width>0 && child.height>0)
                    }
                    if(kind=="note") {
                        val excerpt=root.findViewById<TextView>(R.id.note_excerpt)
                        val lastLine=minOf(excerpt.maxLines,excerpt.layout.lineCount)-1
                        assertTrue("note text clipped at height $heightDp",excerpt.layout.getLineBottom(lastLine)<=excerpt.height)
                    }
                    if(kind=="combined" || kind=="compact") {
                        assertEquals("4:00",root.findViewById<TextView>(R.id.card_total).text.toString())
                        for(id in listOf(R.id.card_name1,R.id.card_name2,R.id.card_name3,R.id.card_name4)) {
                            val name=root.findViewById<TextView>(id)
                            assertEquals("$kind category must remain readable",0,name.layout.getEllipsisCount(0))
                        }
                        assertEquals(android.graphics.Color.parseColor(colors[0]),root.findViewById<TextView>(R.id.card_dot1).currentTextColor)
                        assertEquals(android.view.View.VISIBLE,root.findViewById<android.view.View>(R.id.card_line4).visibility)
                        entry.store.publish(view().put("statistics",stats).put("agenda",agenda).put("latestNote",note))
                        entry.statisticsViews(kind=="compact").reapply(context,root)
                        assertTrue(root.findViewById<TextView>(R.id.card_action).contentDescription.toString().contains("Start"))
                    }
                    root.measure(android.view.View.MeasureSpec.makeMeasureSpec(width,android.view.View.MeasureSpec.EXACTLY),android.view.View.MeasureSpec.makeMeasureSpec(height,android.view.View.MeasureSpec.EXACTLY));root.layout(0,0,width,height)
                    val bitmap=android.graphics.Bitmap.createBitmap(width,height,android.graphics.Bitmap.Config.ARGB_8888);root.draw(android.graphics.Canvas(bitmap))
                    java.io.File(context.getExternalFilesDir(null),"three-cards-$kind-$heightDp.png").outputStream().use {bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}
                    val parcel=android.os.Parcel.obtain();try{views.writeToParcel(parcel,0);parcel.setDataPosition(0);assertNotNull(android.widget.RemoteViews.CREATOR.createFromParcel(parcel))}finally{parcel.recycle()}
                }
                entry.store.publish(view())
                assertEquals(android.view.View.VISIBLE,entry.agendaViews().apply(context,FrameLayout(context)).findViewById<android.view.View>(R.id.agenda_empty).visibility)
                assertEquals(android.view.View.VISIBLE,entry.remoteViews().apply(context,FrameLayout(context)).findViewById<android.view.View>(R.id.card_empty).visibility)
            }
        } finally {val edit=prefs.edit().clear();old.forEach{(k,v)->edit.putString(k,v)};edit.commit()}
    }
    @Test fun newCardLinksQueueOnlyTheIntendedNavigation() {
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        val name="three-card-navigation-"+UUID.randomUUID();val store=QuickEntryStore(context,name)
        try {
            val actions=mapOf("MANUAL" to "manual","CALENDAR" to "calendar","NEW_PLAN" to "new-plan","NEW_TASK" to "new-task","NOTES" to "notes")
            for((action,kind) in actions){assertTrue(store.accept(Intent("app.timeflow.$action")));val request=QuickEntryStore(context,name).peek()!!;assertEquals(kind,request.getString("kind"));assertFalse(request.has("entryId"));store.acknowledge(request.getString("id"))}
            assertFalse(store.accept(Intent("app.timeflow.UNKNOWN")))
        }finally{context.getSharedPreferences(name,0).edit().clear().commit()}
    }
}
