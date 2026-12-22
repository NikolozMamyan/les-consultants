<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261222120000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Correct published English copy and align consulting expertise labels.';
    }

    public function up(Schema $schema): void
    {
        $replacements = [
            'contact' => [
                'Adress' => 'Address',
                'Our adress' => 'Our address',
                '1 SimmerfarmL-8363 Simmerfarm, Luxembourg' => '1 Simmerfarm, L-8363 Simmerfarm',
                '1 Simmerfarm, L-8363 Simmerfarm, Luxembourg' => '1 Simmerfarm, L-8363 Simmerfarm',
            ],
            'home' => [
                'SAMPLE LEARNING PATH' => "Training built for Luxembourg's financial sector",
                'We commit to presenting suitable profiles within 48 hours, with personalised follow-up to meet your specific needs.' => 'We aim to present suitable profiles within 48 hours, with personalised follow-up tailored to your specific needs.',
            ],
            'about' => [
                'What sets Us Apart.' => 'What sets us apart',
                'We present available profiles within 48 hours, carefully selected and vetted.' => 'We aim to present carefully selected, validated profiles within 48 hours.',
                'We present carefully selected, validated profiles available within 48 hours.' => 'We aim to present carefully selected, validated profiles within 48 hours.',
            ],
        ];

        foreach ($this->connection->fetchAllAssociative('SELECT id, slug, content FROM theme_page') as $row) {
            $content = json_decode($row['content'], true, flags: JSON_THROW_ON_ERROR);
            $original = $content;
            foreach ($content as $selector => $value) {
                $content[$selector] = $replacements[$row['slug']][$value] ?? $value;
                $content[$selector] = strtr($content[$selector], [
                    'READY TO MOVE FORWARD ?' => 'READY TO MOVE FORWARD?',
                    'Ready to train your teams ?' => 'Ready to train your teams?',
                    'Legal & Corporate Governance.' => 'Legal & Corporate Governance',
                ]);
            }

            if ('home' === $row['slug']) {
                $selector = '.radar-section .network-label.node-5';
                if ('Training' === ($content[$selector] ?? null)) {
                    $content[$selector] = 'Legal';
                }
            }
            if ('about' === $row['slug']) {
                $selector = '[data-section="mission"] h2';
                if (in_array($content[$selector] ?? null, ['A trusted partner for your critical assignments.', 'A trusted partner for your critical assignments'], true)) {
                    $content[$selector] = 'Connecting your business with specialised expertise';
                }
            }

            if ($content !== $original) {
                $this->addSql('UPDATE theme_page SET content = ? WHERE id = ?', [json_encode($content, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), $row['id']]);
            }
        }
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Published copy corrections cannot be reverted without restoring previous content.');
    }
}
