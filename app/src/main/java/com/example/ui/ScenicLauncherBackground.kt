package com.example.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.R
import com.example.ui.theme.AntonioFontFamily
import com.example.ui.theme.PlusJakartaFontFamily

@Composable
fun ScenicLauncherBackground(
    timeText: String,
    dateText: String,
    modifier: Modifier = Modifier
) {
    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val dateFontSize = (maxHeight.value * 0.028f).coerceIn(13f, 20f).sp
        val clockFontSize = (maxHeight.value * 0.305f).coerceIn(104f, 240f).sp
        val clockTopPadding = (maxHeight.value * 0.055f).coerceIn(22f, 54f).dp

        // 1-qatlam: Asosiy tog' va qoramtir osmon rasmi (orqa fon)
        Image(
            painter = painterResource(id = R.drawable.img_launcher_mountain_bg),
            contentDescription = "Launcher foni",
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize()
        )

        // 2-qatlam: Soat va sana (Tog' cho'qqisi orqasida joylashadi)
        Box(
            contentAlignment = Alignment.TopCenter,
            modifier = Modifier
                .fillMaxSize()
                .padding(top = clockTopPadding)
        ) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.fillMaxWidth()
            ) {
                if (dateText.isNotBlank()) {
                    Text(
                        text = dateText,
                        fontFamily = PlusJakartaFontFamily,
                        fontWeight = FontWeight.Medium,
                        fontSize = dateFontSize,
                        color = Color.White.copy(alpha = 0.90f),
                        letterSpacing = 0.3.sp,
                        textAlign = TextAlign.Center
                    )
                }
                Text(
                    text = timeText.ifBlank { "8:47" },
                    style = TextStyle(
                        fontFamily = AntonioFontFamily,
                        fontWeight = FontWeight.Normal,
                        fontSize = clockFontSize,
                        lineHeight = clockFontSize,
                        letterSpacing = (-2).sp,
                        brush = Brush.verticalGradient(
                            colors = listOf(
                                Color.White.copy(alpha = 0.96f),
                                Color(0xFFF3E8FF).copy(alpha = 0.86f),
                                Color.White.copy(alpha = 0.62f)
                            )
                        )
                    ),
                    textAlign = TextAlign.Center
                )
            }
        }

        // 3-qatlam: Qirqib olingan oldingi tog' cho'qqisi (Soatning pastki qismini orqasiga yashiradi)
        Image(
            painter = painterResource(id = R.drawable.img_launcher_mountain_fg),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize()
        )

        // Pastki ilovalar docki aniq ko'rinishi uchun yengil gradient parda
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        colorStops = arrayOf(
                            0.0f to Color.Transparent,
                            0.65f to Color.Transparent,
                            1.0f to Color(0x8A050811)
                        )
                    )
                )
        )
    }
}

fun formatReformedUzbekDate(
    date: java.util.Date = java.util.Date(),
    withComma: Boolean = false
): String {
    val cal = java.util.Calendar.getInstance().apply { time = date }
    val days = arrayOf(
        "Yakşanba",
        "Duşanba",
        "Seşanba",
        "Çorşanba",
        "Payşanba",
        "Juma",
        "Şanba"
    )
    val months = arrayOf(
        "yanvar",
        "fevral",
        "mart",
        "aprel",
        "may",
        "iyun",
        "iyul",
        "avgust",
        "sentabr",
        "oktabr",
        "noyabr",
        "dekabr"
    )
    val dayIndex = (cal.get(java.util.Calendar.DAY_OF_WEEK) - java.util.Calendar.SUNDAY).coerceIn(0, 6)
    val monthIndex = cal.get(java.util.Calendar.MONTH).coerceIn(0, 11)
    val dayOfMonth = cal.get(java.util.Calendar.DAY_OF_MONTH)
    val dayName = days[dayIndex]
    val monthName = months[monthIndex]
    return if (withComma) "$dayName, $dayOfMonth $monthName" else "$dayName $dayOfMonth $monthName"
}
