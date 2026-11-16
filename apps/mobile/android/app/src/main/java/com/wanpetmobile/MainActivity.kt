package com.wanpetmobile

import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import androidx.core.view.doOnPreDraw
import com.rtngodot.RTNLibGodot
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.swmansion.rnscreens.fragment.restoration.RNScreensFragmentFactory

class MainActivity : ReactActivity() {
  private var launchPoster: View? = null
  private var releaseScheduled = false
  private val releasePoster = Runnable { removeLaunchPoster() }

  private fun removeLaunchPoster() {
    val poster = launchPoster ?: return
    poster.removeCallbacks(releasePoster)
    (poster.parent as? ViewGroup)?.removeView(poster)
    launchPoster = null
    releaseScheduled = false
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    supportFragmentManager.fragmentFactory = RNScreensFragmentFactory()
    super.onCreate(savedInstanceState)
    val content = findViewById<ViewGroup>(android.R.id.content)
    val poster = View(this).apply {
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
      setBackgroundResource(R.drawable.pet_loading_window)
    }
    launchPoster = poster
    content.addView(poster, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    // A broken JS bundle must still be able to show its native error screen.
    poster.postDelayed(releasePoster, 15_000)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      splashScreen.setOnExitAnimationListener { systemPoster -> systemPoster.remove() }
    }
    // Initialize JNI and the host surface before JS creates the engine thread.
    RTNLibGodot.getInstance().init(this)
  }

  fun completeLaunch() {
    val poster = launchPoster ?: return
    if (releaseScheduled) return
    releaseScheduled = true
    // Leave the native image over the first RN draw. Remove it before the next draw.
    poster.doOnPreDraw { poster.post(releasePoster) }
    poster.invalidate()
  }

  override fun onDestroy() {
    releasePoster.run()
    super.onDestroy()
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "WanpetMobile"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
