package app.comicreader.client

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

class MainActivity : FlutterActivity() {
    companion object {
        private const val PDF_CHANNEL = "app.comicreader.client/pdf"
        private const val UPDATER_CHANNEL = "app.comicreader.client/updater"
    }

    private data class OpenPdf(
        val pfd: ParcelFileDescriptor,
        val renderer: PdfRenderer,
    )

    // Android PdfRenderer allows only ONE open PdfRenderer.Page at a time.
    // All open/render/close operations run serially on this single worker thread,
    // and every page is closed immediately inside `use {}` right after rendering.
    private val pdfExecutor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val nextDocId = AtomicInteger(1)
    private val openDocs = HashMap<Int, OpenPdf>()

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        configurePdfChannel(flutterEngine)
        configureUpdaterChannel(flutterEngine)
    }

    private fun configureUpdaterChannel(flutterEngine: FlutterEngine) {
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, UPDATER_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "getAppInfo" -> {
                        try {
                            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                packageManager.getPackageInfo(
                                    packageName,
                                    PackageManager.PackageInfoFlags.of(0),
                                )
                            } else {
                                @Suppress("DEPRECATION")
                                packageManager.getPackageInfo(packageName, 0)
                            }
                            val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                                pkgInfo.longVersionCode.toInt()
                            } else {
                                @Suppress("DEPRECATION")
                                pkgInfo.versionCode
                            }
                            val primaryAbi = Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64-v8a"
                            result.success(
                                mapOf(
                                    "versionName" to (pkgInfo.versionName ?: ""),
                                    "versionCode" to versionCode,
                                    "primaryAbi" to primaryAbi,
                                ),
                            )
                        } catch (e: Throwable) {
                            result.error("APP_INFO", e.message ?: e.javaClass.simpleName, null)
                        }
                    }

                    "installApk" -> {
                        val path = call.argument<String>("path")
                        if (path.isNullOrEmpty()) {
                            result.error("ARG", "Missing APK path", null)
                            return@setMethodCallHandler
                        }
                        try {
                            val allowedDir = File(cacheDir, "update_tmp").canonicalFile
                            val file = File(path).canonicalFile
                            if (!file.path.startsWith(allowedDir.path + File.separator) || !file.isFile || file.length() <= 0L) {
                                result.error("INVALID_APK", "APK file is missing or outside update_tmp", null)
                                return@setMethodCallHandler
                            }
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                                val permIntent = Intent(
                                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:$packageName"),
                                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                startActivity(permIntent)
                                result.success("need_permission")
                                return@setMethodCallHandler
                            }
                            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
                            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                                setDataAndType(uri, "application/vnd.android.package-archive")
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            }
                            startActivity(installIntent)
                            result.success("launched")
                        } catch (e: Throwable) {
                            result.error("INSTALL_ERR", e.message ?: e.javaClass.simpleName, null)
                        }
                    }

                    else -> result.notImplemented()
                }
            }
    }

    private fun configurePdfChannel(flutterEngine: FlutterEngine) {
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, PDF_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "open" -> {
                        val path = call.argument<String>("path")
                        if (path.isNullOrEmpty()) {
                            result.error("ARG", "Missing PDF path", null)
                            return@setMethodCallHandler
                        }
                        pdfExecutor.execute {
                            try {
                                val file = File(path)
                                if (!file.exists() || file.length() <= 0L) {
                                    postError(result, "IO", "PDF file missing or empty")
                                    return@execute
                                }
                                val pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
                                val renderer = try {
                                    PdfRenderer(pfd)
                                } catch (e: Throwable) {
                                    try { pfd.close() } catch (_: Throwable) {}
                                    throw e
                                }
                                val count = renderer.pageCount
                                val aspects = ArrayList<Double>(count)
                                for (i in 0 until count) {
                                    renderer.openPage(i).use { page ->
                                        val w = page.width.coerceAtLeast(1)
                                        val h = page.height.coerceAtLeast(1)
                                        aspects.add(w.toDouble() / h.toDouble())
                                    }
                                }
                                val docId = nextDocId.getAndIncrement()
                                openDocs[docId] = OpenPdf(pfd, renderer)
                                postSuccess(
                                    result,
                                    mapOf(
                                        "docId" to docId,
                                        "pageCount" to count,
                                        "aspects" to aspects,
                                    ),
                                )
                            } catch (e: Throwable) {
                                postError(result, "PDF_OPEN", e.message ?: e.javaClass.simpleName)
                            }
                        }
                    }

                    "renderPage" -> {
                        val docId = call.argument<Int>("docId") ?: -1
                        val pageIndex = call.argument<Int>("pageIndex") ?: -1
                        val widthPx = (call.argument<Int>("widthPx") ?: 1080).coerceIn(360, 2400)
                        pdfExecutor.execute {
                            val entry = openDocs[docId]
                            if (entry == null) {
                                postError(result, "CLOSED", "PDF document is closed")
                                return@execute
                            }
                            if (pageIndex < 0 || pageIndex >= entry.renderer.pageCount) {
                                postError(result, "RANGE", "Page index out of range: $pageIndex")
                                return@execute
                            }
                            try {
                                val bytes = entry.renderer.openPage(pageIndex).use { page ->
                                    val srcW = page.width.coerceAtLeast(1)
                                    val srcH = page.height.coerceAtLeast(1)
                                    val targetW = widthPx
                                    val targetH = ((targetW.toDouble() * srcH) / srcW).toInt().coerceIn(1, 4800)
                                    val bmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
                                    try {
                                        val canvas = Canvas(bmp)
                                        canvas.drawColor(Color.WHITE)
                                        page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                        val out = ByteArrayOutputStream(targetW * targetH / 8)
                                        bmp.compress(Bitmap.CompressFormat.JPEG, 88, out)
                                        out.toByteArray()
                                    } finally {
                                        bmp.recycle()
                                    }
                                }
                                postSuccess(result, bytes)
                            } catch (e: Throwable) {
                                postError(result, "PDF_RENDER", e.message ?: e.javaClass.simpleName)
                            }
                        }
                    }

                    "close" -> {
                        val docId = call.argument<Int>("docId") ?: -1
                        pdfExecutor.execute {
                            closeDocLocked(docId)
                            postSuccess(result, null)
                        }
                    }

                    else -> result.notImplemented()
                }
            }
    }

    private fun closeDocLocked(docId: Int) {
        val entry = openDocs.remove(docId) ?: return
        try { entry.renderer.close() } catch (_: Throwable) {}
        try { entry.pfd.close() } catch (_: Throwable) {}
    }

    private fun postSuccess(result: MethodChannel.Result, value: Any?) {
        mainHandler.post { result.success(value) }
    }

    private fun postError(result: MethodChannel.Result, code: String, message: String) {
        mainHandler.post { result.error(code, message, null) }
    }

    override fun onDestroy() {
        pdfExecutor.execute {
            val ids = openDocs.keys.toList()
            for (id in ids) closeDocLocked(id)
        }
        pdfExecutor.shutdown()
        super.onDestroy()
    }
}
