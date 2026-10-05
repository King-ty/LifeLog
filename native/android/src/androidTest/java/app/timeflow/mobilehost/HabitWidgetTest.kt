package app.timeflow.mobilehost

import android.content.Intent
import android.net.Uri
import android.widget.FrameLayout
import android.widget.TextView
import android.view.View
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class HabitWidgetTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun row(id: String = "water", value: Int = 250) = JSONObject().put("id",id).put("name",if(id=="water")"喝水" else if(id=="read") "阅读" else "散步")
        .put("kind","quantity").put("color","#22A699").put("updatedAt","2026-09-30T00:00:00Z")
        .put("value",value).put("target",2000).put("progress","$value / 2000 ml").put("unit","ml")
        .put("action","habit-increment").put("actionLabel","+250 ml").put("entryId",JSONObject.NULL)
        .put("blocked",false).put("undoId",JSONObject.NULL).put("status","")
    private fun view(value: Int = 250) = JSONObject().put("workspaceId","synthetic-workspace").put("entryId",JSONObject.NULL)
        .put("habits",JSONObject().put("date","2026-09-30").put("timeZone","Asia/Shanghai")
            .put("labels",JSONObject().put("title","今日习惯"))
            .put("rows",JSONArray().put(row(value=value))
                .put(row("read").put("kind","duration").put("value",0).put("target",30).put("unit","分钟").put("progress","0 / 30 分钟").put("action","habit-start").put("actionLabel","计时"))
                .put(row("walk").put("kind","check").put("value",0).put("target",1).put("unit","次").put("progress","0 / 1 次").put("action","habit-check").put("actionLabel","打卡"))))
    private fun intent(token: String) = Intent("app.timeflow.HABIT_WIDGET").setData(Uri.parse("lifelog-widget://habit/$token"))
    @Test fun actionsAreScopedDurableAndRotateOnlyWhenTheTargetChanges() {
        val name="habit-qa-"+UUID.randomUUID();val store=QuickEntryStore(context,name)
        val now=java.time.Instant.parse("2026-09-30T03:00:00Z").toEpochMilli()
        try {
            store.publish(view());val token=store.habitToken(row())!!
            assertFalse(store.accept(intent("forged"),now))
            assertTrue(store.accept(intent(token),now));assertTrue(store.accept(intent(token),now+1000))
            val reopened=QuickEntryStore(context,name)
            assertEquals(token,reopened.peek()!!.getString("id"));assertEquals("Asia/Shanghai",reopened.peek()!!.getString("timeZone"))
            reopened.publish(view());assertEquals(token,reopened.habitToken(row()))
            reopened.publish(view(500));assertNotEquals(token,reopened.habitToken(row(value=500)))
            assertEquals(token,reopened.peek()!!.getString("id")) // publish cannot discard pending work
            assertFalse(reopened.accept(intent(token),now))
            reopened.acknowledge(token);assertNull(reopened.peek())
            assertFalse(reopened.accept(intent(reopened.habitToken(row())!!),now+86400000))
            reopened.select(10,listOf("read"));assertEquals(listOf("read"),QuickEntryStore(context,name).selected(10))
            reopened.publish(view(500).put("workspaceId","another-workspace"))
            assertEquals(emptyList<String>(),reopened.selected(10))
            assertFalse(reopened.accept(intent(token),now))
        } finally {context.getSharedPreferences(name,0).edit().clear().commit()}
    }
    @Test fun staleDefinitionConflictAndUndoCannotKeepWritableButtons() {
        val name="habit-blocked-"+UUID.randomUUID();val store=QuickEntryStore(context,name)
        try {
            val v=view();store.publish(v);val old=store.habitToken(row())!!
            val target=v.getJSONObject("habits").getJSONArray("rows").getJSONObject(0)
            target.put("updatedAt","new-version");store.publish(v);assertNotEquals(old,store.habitToken(target))
            target.put("blocked",true).put("undoId","receipt-id").put("undoAt","2026-09-30T03:00:00Z");store.publish(v)
            assertNull(store.habitToken(target));assertNotNull(store.habitToken(target,true))
            target.put("undoId",JSONObject.NULL);store.publish(v);assertNull(store.habitToken(target,true))
        }finally{context.getSharedPreferences(name,0).edit().clear().commit()}
    }
    @Test fun olderForegroundProjectionCannotOverwriteACommittedBackgroundResult() {
        val name="habit-revision-"+UUID.randomUUID();val store=QuickEntryStore(context,name)
        try {
            store.publish(view(500).put("revision",10))
            store.publish(view(250).put("revision",9))
            assertEquals(500.0,store.view()!!.getJSONObject("habits").getJSONArray("rows").getJSONObject(0).getDouble("value"),0.001)
            // Language / time changes at the same revision must still publish.
            store.publish(view(500).put("revision",10).put("locale","en"))
            assertEquals("en",store.view()!!.getString("locale"))
        } finally { context.getSharedPreferences(name,0).edit().clear().commit() }
    }
    @Test fun compactCardsRenderWithinBoundsAndSurviveRemoteViewsParcel() {
        val name="habit-render-"+UUID.randomUUID();val store=QuickEntryStore(context,name)
        try {
            store.publish(view());val action=android.app.PendingIntent.getActivity(context,0,Intent(),android.app.PendingIntent.FLAG_IMMUTABLE)
            InstrumentationRegistry.getInstrumentation().runOnMainSync {
                for(single in listOf(false,true)) for(widthDp in listOf(144,160,180,320)) for(heightDp in listOf(140,170)) {
                    val remote=HabitCards(context,store).render(single,0,{action},action)
                    val root=remote.apply(context,FrameLayout(context)) as android.view.ViewGroup
                    val density=context.resources.displayMetrics.density
                    val w=(widthDp*density).toInt();val h=(heightDp*density).toInt()
                    root.measure(View.MeasureSpec.makeMeasureSpec(w,View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(h,View.MeasureSpec.EXACTLY));root.layout(0,0,w,h)
                    val ids=if(single)listOf(R.id.habit_heading,R.id.habit_value,R.id.habit_action1,R.id.habit_brand) else listOf(R.id.habit_name1,R.id.habit_name3,R.id.habit_action1,R.id.habit_action3,R.id.habit_brand)
                    for(id in ids) {
                        val child=root.findViewById<TextView>(id);val r=android.graphics.Rect();child.getDrawingRect(r);root.offsetDescendantRectToMyCoords(child,r)
                        assertTrue("$single/$widthDp $id clipped $r",r.left>=root.paddingLeft && r.right<=w-root.paddingRight && r.top>=root.paddingTop && r.bottom<=h-root.paddingBottom)
                        assertTrue("collapsed",child.height>0 && child.width>0)
                        assertEquals("label ellipsized: ${child.text}",0,child.layout.getEllipsisCount(0))
                    }
                    if(single) {
                        val value=root.findViewById<TextView>(R.id.habit_value)
                        val bounds=android.graphics.Rect();value.getDrawingRect(bounds);root.offsetDescendantRectToMyCoords(value,bounds)
                        assertTrue("value glyph is vertically clipped at ${widthDp}x${heightDp}",value.layout.getLineBottom(0)<=value.height)
                        val parent=value.parent as View
                        assertTrue("value exceeds its allocated row at ${widthDp}x${heightDp}",value.top>=0 && value.bottom<=parent.height)
                    }
                    val bitmap=android.graphics.Bitmap.createBitmap(w,h,android.graphics.Bitmap.Config.ARGB_8888);root.draw(android.graphics.Canvas(bitmap))
                    java.io.File(context.getExternalFilesDir(null),"habits-$single-$widthDp-$heightDp.png").outputStream().use{bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}
                    val parcel=android.os.Parcel.obtain();try{remote.writeToParcel(parcel,0);parcel.setDataPosition(0);assertNotNull(android.widget.RemoteViews.CREATOR.createFromParcel(parcel))}finally{parcel.recycle()}
                }
            }
        } finally{context.getSharedPreferences(name,0).edit().clear().commit()}
    }
}
