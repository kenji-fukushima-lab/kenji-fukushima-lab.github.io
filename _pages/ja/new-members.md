---
page_id: new-members
layout: page
permalink: /join/new-members/
lang: ja
title: 新メンバーにお願いしたい手続き
last_updated: 2026-11-10
nav: false
---

当研究室へ参加することが決まった方々にお願いしたい手続きを以下に説明します。博士研究員、大学院生、技術補佐員、秘書、その他すべての研究室メンバーに共通する手続きです。外部から当研究室を訪問されている方も、目安として１ヶ月以上滞在される場合は同様の手続きをお願いします。以下で説明する手順は、着任日前に済ませていただいても大丈夫です。

## Issueフォームでメンバー情報を登録する

[新規メンバー登録フォーム](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=3_member_registration.yml)を開き、氏名・役職・GitHubユーザー名・公開希望日などをご記入ください。GitHubユーザー名は必須です。その他の項目は、研究室ウェブサイトで公開したい情報・リンクしたいアカウントのみ入力してください。メンバー情報は[プロフィール更新フォーム](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=2_profile_update.yml)からいつでも変更可能です。この申請をもとに、研究室のタスク管理に使用するプライベートリポジトリ[kflab](https://github.com/kfuku52/kflab)へ招待いたします。

## プロフィール写真を添付する

登録フォームの「プロフィール写真」欄に、正方形に近い写真を1枚ドラッグ&ドロップしてください。本人写真を公開したくない場合は、他の写真やイラストでも大丈夫です。写真を添付しない場合は、既定の画像を使用します。現メンバーの例は[メンバーページ]({{ '/people/' | relative_url }})でご確認いただけます。

## 承認手順

Issue を送信すると、登録用のプルリクエスト（PR）が自動で作成されます。福島（GitHub では `kfuku52`）が PR を承認し、サイトの検査に合格すると、自動でマージされます。内容を修正するときは Issue の本文を編集してください。更新された PR には再承認が必要です。

マージ後、公開希望日以降の最初の正常なビルドで[メンバーページ]({{ '/people/' | relative_url }})に掲載されます。定期ビルドは毎日 00:00（日本時間）に開始予定ですが、遅れる場合があります。

## 遺伝研のメールアドレス

遺伝研では、末尾が `@nig.ac.jp` のメールアドレスが発行されます。アドレスを決める際は、`kenji.fukushima@nig.ac.jp` のように、ローマ字の名と姓をピリオドでつないだ `FIRSTNAME.LASTNAME@nig.ac.jp` の形式をおすすめします。

[メンバー募集の案内に戻る]({{ '/join/' | relative_url }})
