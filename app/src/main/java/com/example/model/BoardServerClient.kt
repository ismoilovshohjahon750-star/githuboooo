package com.example.model

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

class BoardServerClient(
    private val context: Context,
    private val prefs: SmartBoardPreferences,
    private val deviceMacAddress: String,
    private val hardwareId: String,
    private val onUnlockRequested: (teacherName: String, durationMinutes: Int, targetRoomId: String) -> Unit,
    private val onLockRequested: (targetRoomId: String) -> Unit,
    private val onExtendRequested: (additionalMinutes: Int) -> Unit
) {
    private val tag = "BoardServerClient"

    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private var pollingJob: Job? = null
    @Volatile
    private var currentCall: okhttp3.Call? = null
    @Volatile
    private var activeServerUrl: String = SmartBoardConfig.DEFAULT_SERVER_URL
    @Volatile
    private var lastLocalRegisterMs: Long = 0L

    var isPollingActive = false
        private set

    var lastStatusMessage = "Serverga ulanmoqda..."
        private set(value) {
            field = value
            LessonSessionManager.botStatusText.value = value
        }

    fun startPolling(serverUrl: String, scope: CoroutineScope) {
        stopPolling()

        val cleanUrl = serverUrl.trim()
            .removeSuffix("/")
            .ifBlank { SmartBoardConfig.DEFAULT_SERVER_URL }
        activeServerUrl = cleanUrl

        pollingJob = scope.launch(Dispatchers.IO) {
            isPollingActive = true
            lastStatusMessage = "Render serverga ulanmoqda..."
            Log.d(tag, "Starting Render server polling: $cleanUrl")

            var backoffDelay = 1500L

            while (isActive) {
                var hadError = false
                try {
                    val config = prefs.loadConfig()
                    val pollPayload = JSONObject().apply {
                        put("mac", deviceMacAddress)
                        put("boardId", config.boardId)
                        put("roomName", config.roomName)
                        put("isLocked", LessonSessionManager.isLocked.value)
                        put("secondsRemaining", LessonSessionManager.activeSeconds.value)
                        put("teacherName", LessonSessionManager.teacherName.value)
                        put("hardwareId", hardwareId)
                        put("appVersion", "1.0")
                    }

                    val mediaType = "application/json; charset=utf-8".toMediaType()
                    val requestBody = pollPayload.toString().toRequestBody(mediaType)
                    val request = Request.Builder()
                        .url("$cleanUrl/api/board/poll")
                        .post(requestBody)
                        .build()

                    val call = client.newCall(request)
                    currentCall = call

                    call.execute().use { response ->
                        currentCall = null
                        val bodyString = response.body?.string()

                        if (response.isSuccessful && bodyString != null) {
                            backoffDelay = 1500L
                            lastStatusMessage = "Render Server: Ulangan (24/7 Faol)"

                            val json = JSONObject(bodyString)
                            if (json.optBoolean("status", false) || json.optString("status") == "ok") {
                                val regRoomName = if (json.isNull("registeredRoomName")) "" else json.optString("registeredRoomName", "")
                                val regRoomId = if (json.isNull("registeredRoomId")) "" else json.optString("registeredRoomId", "")
                                val serverDeployEpoch = if (json.isNull("deployEpoch")) "" else json.optString("deployEpoch", "")
                                val isRegistered = json.optBoolean("isRegistered", false)

                                val savedEpoch = prefs.getDeployEpoch()
                                val epochChanged = serverDeployEpoch.isNotBlank() && savedEpoch.isNotBlank() && serverDeployEpoch != savedEpoch

                                if (epochChanged) {
                                    Log.i(tag, "Server yangi deploy aniqlandi ($savedEpoch -> $serverDeployEpoch). Eski ma’lumotlar tozalanmoqda...")
                                    com.example.util.DeployResetHelper.wipeOperationalDataForServerReset(context)
                                    prefs.saveConfig(config.copy(roomName = "", isRegistered = false))
                                    prefs.setBoardRegistered(false)
                                    prefs.setServerSynced(false)
                                    prefs.setDeployEpoch(serverDeployEpoch)
                                    withContext(Dispatchers.Main) {
                                        LessonSessionManager.onBoardUnregisteredFromBot?.invoke()
                                        LessonSessionManager.onDataChangedFromApi?.invoke()
                                    }
                                } else if (isRegistered && regRoomName.isNotBlank()) {
                                    val resolvedId = regRoomId.ifBlank { config.boardId }
                                    val needsUpdate = !config.isRegistered ||
                                        regRoomName != config.roomName ||
                                        resolvedId != config.boardId
                                    if (serverDeployEpoch.isNotBlank() && serverDeployEpoch != savedEpoch) {
                                        prefs.setDeployEpoch(serverDeployEpoch)
                                    }
                                    if (!prefs.wasServerSynced()) {
                                        prefs.setServerSynced(true)
                                    }
                                    if (needsUpdate) {
                                        Log.i(tag, "Doska xona ma'lumoti serverdan yangilandi: $regRoomName ($resolvedId)")
                                        prefs.saveConfig(
                                            config.copy(
                                                boardId = resolvedId,
                                                roomName = regRoomName,
                                                isRegistered = true
                                            )
                                        )
                                        prefs.setBoardRegistered(true)
                                        withContext(Dispatchers.Main) {
                                            LessonSessionManager.onBoardRegisteredFromBot?.invoke(resolvedId, regRoomName)
                                        }
                                    }
                                } else if (!isRegistered && config.isRegistered) {
                                    val withinRegisterGrace = (System.currentTimeMillis() - lastLocalRegisterMs) < 6000L
                                    if (!withinRegisterGrace && prefs.wasServerSynced()) {
                                        Log.i(tag, "Server bazasi yangilangani yoki xona o'chirilgani sababli mahalliy holat tozalandi.")
                                        com.example.util.DeployResetHelper.wipeOperationalDataForServerReset(context)
                                        prefs.saveConfig(config.copy(roomName = "", isRegistered = false))
                                        prefs.setBoardRegistered(false)
                                        prefs.setServerSynced(false)
                                        if (serverDeployEpoch.isNotBlank()) {
                                            prefs.setDeployEpoch(serverDeployEpoch)
                                        }
                                        withContext(Dispatchers.Main) {
                                            LessonSessionManager.onBoardUnregisteredFromBot?.invoke()
                                            LessonSessionManager.onDataChangedFromApi?.invoke()
                                        }
                                    }
                                } else if (savedEpoch.isBlank() && serverDeployEpoch.isNotBlank()) {
                                    prefs.setDeployEpoch(serverDeployEpoch)
                                }

                                val commandObj = json.optJSONObject("command")
                                if (commandObj != null) {
                                    handleServerCommand(cleanUrl, commandObj)
                                }
                            }
                        } else {
                            hadError = true
                            val code = response.code
                            lastStatusMessage = "Server javobi: $code (Kutilmoqda...)"
                            Log.w(tag, "Render server response error: $code")
                        }
                    }
                } catch (e: Exception) {
                    hadError = true
                    currentCall = null
                    if (!isActive) break

                    if (e is java.net.SocketTimeoutException) {
                        Log.d(tag, "Server poll timeout (normal interval)")
                    } else if (e is IOException) {
                        lastStatusMessage = "Serverga qayta ulanmoqda..."
                        Log.w(tag, "Server reconnecting: ${e.message}")
                    } else {
                        lastStatusMessage = "Server kutilmoqda..."
                        Log.w(tag, "Server polling error: ${e.message}")
                    }
                } finally {
                    currentCall = null
                }

                if (hadError) {
                    delay(backoffDelay)
                    backoffDelay = (backoffDelay * 2).coerceAtMost(10000L)
                } else {
                    delay(1500L)
                }
            }

            isPollingActive = false
        }
    }

    private val executedCommandIds = java.util.Collections.synchronizedSet(LinkedHashSet<String>())

    private suspend fun handleServerCommand(serverUrl: String, cmd: JSONObject) {
        val cmdId = cmd.optString("id", "")
        val type = cmd.optString("type", "").uppercase()
        val targetRoomId = cmd.optString("targetRoomId", "")
        val teacherName = cmd.optString("teacherName", "Ōqituvçi")
        val durationMinutes = cmd.optInt("durationMinutes", 45)
        val minutes = cmd.optInt("minutes", 10)

        Log.d(tag, "Server command received: $type (ID: $cmdId) for target: $targetRoomId")

        if (cmdId.isNotBlank()) {
            if (executedCommandIds.contains(cmdId)) {
                acknowledgeCommand(serverUrl, cmdId)
                return
            }
            executedCommandIds.add(cmdId)
            if (executedCommandIds.size > 100) {
                val it = executedCommandIds.iterator()
                if (it.hasNext()) {
                    it.next()
                    it.remove()
                }
            }
            acknowledgeCommand(serverUrl, cmdId)
        }

        withContext(Dispatchers.Main) {
            when (type) {
                "UNLOCK" -> {
                    onUnlockRequested(teacherName, durationMinutes, targetRoomId)
                }
                "LOCK" -> {
                    onLockRequested(targetRoomId)
                }
                "EXTEND" -> {
                    onExtendRequested(minutes)
                }
                "UNREGISTER" -> {
                    val cfg = prefs.loadConfig()
                    prefs.saveConfig(cfg.copy(roomName = "", isRegistered = false))
                    prefs.setBoardRegistered(false)
                    LessonSessionManager.onBoardUnregisteredFromBot?.invoke()
                }
            }
        }
    }

    fun requestRegistrationFromServer() {
        val config = prefs.loadConfig()
        val url = config.serverUrl.trim().removeSuffix("/").ifBlank { activeServerUrl }
        val payload = JSONObject().apply {
            put("mac", deviceMacAddress)
            put("boardId", config.boardId)
            put("hardwareId", hardwareId)
        }
        postAsync("$url/api/board/request-registration", payload)
    }

    fun registerBoardOnServer(boardId: String, roomName: String) {
        lastLocalRegisterMs = System.currentTimeMillis()
        val config = prefs.loadConfig()
        val url = config.serverUrl.trim().removeSuffix("/").ifBlank { activeServerUrl }
        val payload = JSONObject().apply {
            put("mac", deviceMacAddress)
            put("boardId", boardId.ifBlank { config.boardId })
            put("hardwareId", hardwareId)
            put("roomName", roomName)
        }
        postAsync("$url/api/board/register", payload) { body ->
            try {
                val json = JSONObject(body)
                val epoch = if (json.isNull("deployEpoch")) "" else json.optString("deployEpoch", "")
                if (epoch.isNotBlank()) {
                    prefs.setDeployEpoch(epoch)
                }
                prefs.setServerSynced(true)
            } catch (_: Exception) {}
        }
    }

    fun notifyLessonExpired() {
        val config = prefs.loadConfig()
        val url = config.serverUrl.trim().removeSuffix("/").ifBlank { activeServerUrl }
        val payload = JSONObject().apply {
            put("mac", deviceMacAddress)
            put("boardId", config.boardId)
            put("hardwareId", hardwareId)
            put("roomName", config.roomName)
            put("teacherName", LessonSessionManager.teacherName.value)
        }
        postAsync("$url/api/board/lesson-expired", payload)
    }

    private fun acknowledgeCommand(serverUrl: String, commandId: String) {
        val payload = JSONObject().apply {
            put("commandId", commandId)
            put("mac", deviceMacAddress)
        }
        postAsync("$serverUrl/api/board/ack", payload)
    }

    private fun postAsync(
        url: String,
        payload: JSONObject,
        onSuccessBody: ((String) -> Unit)? = null
    ) {
        try {
            val mediaType = "application/json; charset=utf-8".toMediaType()
            val requestBody = payload.toString().toRequestBody(mediaType)
            val request = Request.Builder()
                .url(url)
                .post(requestBody)
                .build()

            client.newCall(request).enqueue(object : okhttp3.Callback {
                override fun onFailure(call: okhttp3.Call, e: IOException) {
                    Log.w(tag, "POST failed ($url): ${e.message}")
                }

                override fun onResponse(call: okhttp3.Call, response: okhttp3.Response) {
                    response.use { resp ->
                        if (resp.isSuccessful && onSuccessBody != null) {
                            val body = resp.body?.string().orEmpty()
                            if (body.isNotBlank()) onSuccessBody(body)
                        }
                    }
                }
            })
        } catch (_: Exception) {}
    }

    fun stopPolling() {
        pollingJob?.cancel()
        pollingJob = null
        try {
            currentCall?.cancel()
            client.dispatcher.cancelAll()
        } catch (_: Exception) {}
        currentCall = null
        isPollingActive = false
    }
}
