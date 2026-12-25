import com.android.build.api.dsl.LibraryExtension
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

// AGP 9 enables the new DSL by default; the legacy `android { }` accessor casts
// source sets to the removed AndroidLibrarySourceSet type and fails the build.
extensions.configure<LibraryExtension> {
    namespace = "app.timeflow.mobilehost"
    compileSdk = 36

    defaultConfig {
        minSdk = 26

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        consumerProguardFiles("consumer-rules.pro")
    }

    sourceSets.getByName("main").assets.srcDir("build/generated/widget-assets")

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

dependencies {

    implementation("androidx.core:core-ktx:1.9.0")
    implementation("androidx.appcompat:appcompat:1.6.0")
    implementation("com.google.android.material:material:1.7.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.5")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.1")
    implementation(project(":tauri-android"))
}

// The shared worker is built by android:prepare; do not ship an empty worker.
// Resolve paths through providers so the task stays configuration-cache safe.
val widgetWorker = layout.buildDirectory.file("generated/widget-assets/lifelog-widget-worker.js")
val widgetWorkerDigest = layout.buildDirectory.file("generated/widget-assets/lifelog-widget-worker.sha256")
val verifyWidgetWorker = tasks.register("verifyWidgetWorker") {
    val worker = widgetWorker
    val digest = widgetWorkerDigest
    inputs.files(worker, digest)
    doLast {
        check(worker.get().asFile.isFile && digest.get().asFile.isFile) {
            "Missing shared widget worker. Run npm run android:prepare first."
        }
    }
}
tasks.named("preBuild") {
    dependsOn(verifyWidgetWorker)
}
